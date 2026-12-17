import { Types } from 'mongoose';
import type { Application, ApplicationInput, ApplicationUpdate, AppHealth, Environment, Paginated } from '@phoenix/shared';
import { ApplicationModel } from '../models/application';
import { MonitoringMetricModel } from '../models/monitoring';
import { conflict, notFound } from '../middleware/errors';
import { assertSafeUrl, SsrfError } from '../security/ssrf';
import { AppError } from '../middleware/errors';
import { hashToken, randomToken } from '../security/tokens';
import { normalisePage, type PageQuery } from './pagination';
import type { ApplicationHooks } from './ports';

export const INGEST_TOKEN_PREFIX = 'phx_ing_';

interface AppLean {
  _id: Types.ObjectId;
  name: string;
  baseUrl: string;
  environment: Environment;
  description?: string | null;
  monitoringIntervalMs: number;
  healthEndpoint: string;
  endpoints?: string[];
  authHeaderName?: string | null;
  authHeaderValueEnc?: unknown;
  status: AppHealth;
  lastCheckedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface LatestMetric {
  responseTime: number | null;
  errorRate: number | null;
  cpuUsage: number | null;
  memoryUsage: number | null;
}

export function toApplicationDto(a: AppLean, latest?: LatestMetric): Application {
  return {
    id: String(a._id),
    name: a.name,
    baseUrl: a.baseUrl,
    environment: a.environment,
    description: a.description ?? '',
    monitoringIntervalMs: a.monitoringIntervalMs,
    healthEndpoint: a.healthEndpoint,
    endpoints: a.endpoints ?? [],
    authHeaderConfigured: Boolean(a.authHeaderName),
    status: a.status,
    lastCheckedAt: a.lastCheckedAt ? new Date(a.lastCheckedAt).toISOString() : null,
    ...(latest ? { latest } : {}),
    createdAt: new Date(a.createdAt).toISOString(),
    updatedAt: new Date(a.updatedAt).toISOString(),
  };
}

export interface ApplicationServiceOptions {
  allowedHosts: readonly string[];
  hooks?: ApplicationHooks;
  /** Skip DNS/SSRF validation of baseUrl (tests only). */
  skipUrlCheck?: boolean;
}

export class ApplicationService {
  constructor(private readonly opts: ApplicationServiceOptions) {}

  private async checkUrl(baseUrl: string): Promise<void> {
    if (this.opts.skipUrlCheck) return;
    try {
      await assertSafeUrl(baseUrl, { allowedHosts: this.opts.allowedHosts });
    } catch (e) {
      if (e instanceof SsrfError) {
        throw new AppError('VALIDATION_ERROR', `baseUrl is not allowed (${e.reason}). Add the host to MONITOR_ALLOWED_HOSTS for local targets.`);
      }
      throw e;
    }
  }

  private async latestFor(ids: Types.ObjectId[]): Promise<Map<string, LatestMetric>> {
    if (ids.length === 0) return new Map();
    const rows = await MonitoringMetricModel.aggregate<{ _id: Types.ObjectId } & LatestMetric>([
      { $match: { applicationId: { $in: ids }, timestamp: { $gte: new Date(Date.now() - 24 * 3600_000) } } },
      { $sort: { timestamp: -1 } },
      {
        $group: {
          _id: '$applicationId',
          responseTime: { $first: '$responseTime' },
          errorRate: { $first: '$errorRate' },
          cpuUsage: { $first: '$cpuUsage' },
          memoryUsage: { $first: '$memoryUsage' },
        },
      },
    ]);
    return new Map(rows.map((r) => [String(r._id), { responseTime: r.responseTime ?? null, errorRate: r.errorRate ?? null, cpuUsage: r.cpuUsage ?? null, memoryUsage: r.memoryUsage ?? null }]));
  }

  async list(q: PageQuery & { environment?: Environment; status?: AppHealth }): Promise<Paginated<Application>> {
    const { page, limit, skip } = normalisePage(q);
    const filter: Record<string, unknown> = {};
    if (q.environment) filter.environment = q.environment;
    if (q.status) filter.status = q.status;
    const [docs, total] = await Promise.all([
      ApplicationModel.find(filter).sort({ name: 1 }).skip(skip).limit(limit).lean(),
      ApplicationModel.countDocuments(filter),
    ]);
    const apps = docs as unknown as AppLean[];
    const latest = await this.latestFor(apps.map((a) => a._id));
    return {
      items: apps.map((a) => toApplicationDto(a, latest.get(String(a._id)))),
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async get(id: string): Promise<Application> {
    const doc = await ApplicationModel.findById(id).lean();
    if (!doc) throw notFound('Application');
    const latest = await this.latestFor([doc._id]);
    return toApplicationDto(doc as unknown as AppLean, latest.get(String(doc._id)));
  }

  /** Creates an app. The ingest token is returned exactly once and stored only as a hash. */
  async create(input: ApplicationInput, createdBy: string): Promise<{ application: Application; ingestToken: string }> {
    await this.checkUrl(input.baseUrl);
    if (await ApplicationModel.exists({ name: input.name })) throw conflict('An application with this name already exists');
    const ingestToken = INGEST_TOKEN_PREFIX + randomToken(32);
    const doc = new ApplicationModel({
      name: input.name,
      baseUrl: input.baseUrl,
      environment: input.environment,
      description: input.description ?? '',
      monitoringIntervalMs: input.monitoringIntervalMs ?? 30_000,
      healthEndpoint: input.healthEndpoint ?? '/health',
      endpoints: input.endpoints ?? [],
      ingestTokenHash: hashToken(ingestToken),
      ingestTokenIssuedAt: new Date(),
      authHeaderName: input.authHeader?.name ?? null,
      createdBy: Types.ObjectId.isValid(createdBy) ? createdBy : null,
    });
    if (input.authHeader) doc.set('authHeaderValue', input.authHeader.value);
    await doc.save();
    const application = toApplicationDto(doc.toObject() as unknown as AppLean);
    if (this.opts.hooks?.onCreated) await this.opts.hooks.onCreated(application).catch(() => undefined);
    return { application, ingestToken };
  }

  async update(id: string, input: ApplicationUpdate): Promise<Application> {
    if (input.baseUrl) await this.checkUrl(input.baseUrl);
    const doc = await ApplicationModel.findById(id).select('+authHeaderValueEnc');
    if (!doc) throw notFound('Application');
    if (input.name && input.name !== doc.name && (await ApplicationModel.exists({ name: input.name }))) {
      throw conflict('An application with this name already exists');
    }
    const { authHeader, ...rest } = input;
    for (const [k, v] of Object.entries(rest)) if (v !== undefined) doc.set(k, v);
    if (authHeader) {
      doc.authHeaderName = authHeader.name;
      doc.set('authHeaderValue', authHeader.value);
    }
    await doc.save();
    return this.get(id);
  }

  async remove(id: string): Promise<Application> {
    const doc = await ApplicationModel.findByIdAndDelete(id).lean();
    if (!doc) throw notFound('Application');
    const dto = toApplicationDto(doc as unknown as AppLean);
    if (this.opts.hooks?.onDeleted) await this.opts.hooks.onDeleted(dto).catch(() => undefined);
    return dto;
  }

  /** Issues a new ingest token (old one stops working). Returned once. */
  async rotateIngestToken(id: string): Promise<{ ingestToken: string }> {
    const ingestToken = INGEST_TOKEN_PREFIX + randomToken(32);
    const res = await ApplicationModel.updateOne(
      { _id: id },
      { $set: { ingestTokenHash: hashToken(ingestToken), ingestTokenIssuedAt: new Date() } },
    );
    if (res.matchedCount === 0) throw notFound('Application');
    return { ingestToken };
  }

  /** Resolves an ingest token (push path) to its application, or null. */
  async findByIngestToken(token: string | undefined): Promise<Application | null> {
    if (!token || !token.startsWith(INGEST_TOKEN_PREFIX) || token.length > 128) return null;
    const doc = await ApplicationModel.findOne({ ingestTokenHash: hashToken(token) }).lean();
    return doc ? toApplicationDto(doc as unknown as AppLean) : null;
  }

  /** Decrypts the monitored app's auth header just in time for probing. Server-side only. */
  async getAuthHeader(id: string): Promise<{ name: string; value: string } | null> {
    const doc = await ApplicationModel.findById(id).select('+authHeaderValueEnc');
    if (!doc?.authHeaderName) return null;
    const value = doc.decryptField('authHeaderValue');
    return value ? { name: doc.authHeaderName, value } : null;
  }
}
