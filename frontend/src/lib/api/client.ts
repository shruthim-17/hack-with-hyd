import axios, {
  AxiosError,
  type AxiosInstance,
  type AxiosRequestConfig,
  type InternalAxiosRequestConfig,
} from 'axios';
import { API_ROUTES, type ApiError, type AuthResponse } from '@phoenix/shared';
import { tokenStore } from './tokenStore';

/** Normalised error for every failed request (body shape: spec §19). */
export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string | null;
  readonly details: unknown;

  constructor(status: number, body: Partial<ApiError> | null, fallback: string) {
    super(body?.message ?? fallback);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = body?.code ?? (status === 0 ? 'NETWORK_ERROR' : 'INTERNAL_ERROR');
    this.requestId = body?.requestId ?? null;
    this.details = body?.details;
  }
}

export function toApiError(err: unknown): ApiRequestError {
  if (err instanceof ApiRequestError) return err;
  if (err instanceof AxiosError) {
    const data = err.response?.data as Partial<ApiError> | undefined;
    const body = data && typeof data === 'object' && 'message' in data ? data : null;
    return new ApiRequestError(
      err.response?.status ?? 0,
      body,
      err.response ? `Request failed (${err.response.status})` : 'Cannot reach the Phoenix API',
    );
  }
  return new ApiRequestError(0, null, err instanceof Error ? err.message : 'Unknown error');
}

type RetriableConfig = InternalAxiosRequestConfig & { _retry?: boolean };

const NO_REFRESH_PATHS: readonly string[] = [
  API_ROUTES.auth.login,
  API_ROUTES.auth.register,
  API_ROUTES.auth.refresh,
  API_ROUTES.auth.logout,
];

export interface ApiClientOptions {
  baseURL?: string;
  /** Called when the refresh token is rejected (session over). */
  onAuthFailure?: () => void;
}

/**
 * Axios instance with bearer auth and a single-flight refresh on 401: concurrent 401s share one
 * POST /auth/refresh, then each original request is retried once with the new token.
 */
export function createApiClient(options: ApiClientOptions = {}): {
  http: AxiosInstance;
  refresh: () => Promise<AuthResponse>;
  setAuthFailureHandler: (fn: (() => void) | undefined) => void;
} {
  const http = axios.create({
    baseURL: options.baseURL ?? '/api',
    withCredentials: true,
    timeout: 20_000,
    headers: { 'Content-Type': 'application/json' },
  });
  let onAuthFailure = options.onAuthFailure;
  let inflight: Promise<AuthResponse> | null = null;

  const refresh = (): Promise<AuthResponse> => {
    if (!inflight) {
      inflight = http
        .post<AuthResponse>(API_ROUTES.auth.refresh, undefined, {
          _retry: true,
        } as AxiosRequestConfig)
        .then((res) => {
          tokenStore.set(res.data.accessToken);
          return res.data;
        })
        .catch((err: unknown) => {
          tokenStore.set(null);
          throw toApiError(err);
        })
        .finally(() => {
          inflight = null;
        });
    }
    return inflight;
  };

  http.interceptors.request.use((config) => {
    const token = tokenStore.get();
    if (token) config.headers.set('Authorization', `Bearer ${token}`);
    return config;
  });

  http.interceptors.response.use(undefined, async (error: unknown) => {
    if (!(error instanceof AxiosError) || !error.config) throw toApiError(error);
    const config = error.config as RetriableConfig;
    const path = config.url ?? '';
    if (
      error.response?.status !== 401 ||
      config._retry ||
      NO_REFRESH_PATHS.some((p) => path.endsWith(p))
    ) {
      throw toApiError(error);
    }
    config._retry = true;
    let auth: AuthResponse;
    try {
      auth = await refresh();
    } catch (err) {
      onAuthFailure?.();
      throw toApiError(err);
    }
    config.headers.set('Authorization', `Bearer ${auth.accessToken}`);
    // A failure of the retried request passes through this interceptor again (_retry is set).
    return http.request(config);
  });

  return {
    http,
    refresh,
    setAuthFailureHandler: (fn) => {
      onAuthFailure = fn;
    },
  };
}

/** App-wide singleton. */
export const apiClient = createApiClient();
export const http = apiClient.http;
