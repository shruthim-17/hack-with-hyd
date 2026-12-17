import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AuthResponse, LoginInput, RegisterInput, User } from '@phoenix/shared';
import { apiClient } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import { tokenStore } from '@/lib/api/tokenStore';
import { AuthContext, type AuthContextValue, type AuthStatus } from './authContext';

/**
 * Session bootstrap: try the httpOnly refresh cookie once on mount. The access token stays in
 * memory (tokenStore); the axios interceptor refreshes it on 401.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [user, setUser] = useState<User | null>(null);

  const accept = useCallback((res: AuthResponse) => {
    tokenStore.set(res.accessToken);
    setUser(res.user);
    setStatus('authenticated');
    return res.user;
  }, []);

  const signOutLocally = useCallback(() => {
    tokenStore.set(null);
    setUser(null);
    setStatus('anonymous');
    qc.clear();
  }, [qc]);

  useEffect(() => {
    apiClient.setAuthFailureHandler(signOutLocally);
    let cancelled = false;
    apiClient
      .refresh()
      .then((res) => {
        if (!cancelled) accept(res);
      })
      .catch(() => {
        if (!cancelled) setStatus('anonymous');
      });
    return () => {
      cancelled = true;
      apiClient.setAuthFailureHandler(undefined);
    };
  }, [accept, signOutLocally]);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      user,
      login: async (input: LoginInput) => accept(await api.auth.login(input)),
      register: async (input: RegisterInput) => accept(await api.auth.register(input)),
      logout: async () => {
        try {
          await api.auth.logout();
        } finally {
          signOutLocally();
        }
      },
    }),
    [status, user, accept, signOutLocally],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
