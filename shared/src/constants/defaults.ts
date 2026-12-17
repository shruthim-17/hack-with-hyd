/** Default tunables (spec §6, §7, §10, §11, §12). Runtime values live in SystemConfiguration. */
export const DEFAULTS = {
  monitorIntervalMs: { demo: 5_000, default: 30_000, min: 5_000 },
  detection: {
    errorRatePct: 10,
    latencyMs: 2000,
    cpuPct: 85,
    memoryPct: 90,
    repeatedExceptions: 5,
    exceptionWindowMs: 60_000,
    breachesK: 2,
    windowN: 3,
    cooldownMs: { demo: 30_000, default: 120_000 },
    ewmaAlpha: 0.3,
    ewmaK: 3,
  },
  memory: {
    /** Hindsight bank id per monitored application: `phoenix-app-<applicationId>`. */
    bankPrefix: 'phoenix-app-',
    recallMaxTokens: 4096,
    recallBudget: 'mid',
    reflectBudget: 'low',
    hindsightTimeoutMs: 8_000,
    minSimilarity: 0.75,
    topK: 5,
    rankWeights: { similarity: 0.6, outcome: 0.25, recency: 0.15 },
  },
  healing: { approvalExpiryMs: 10 * 60_000, lockTtlMs: 120_000, maxAutoAttempts: 1 },
  verification: { windowSeconds: { demo: 15, default: 60 }, minHealthySamples: 3 },
  ai: { timeoutMs: 15_000, maxRetries: 2 },
  pagination: { defaultLimit: 20, maxLimit: 100 },
  socketThrottleMs: 1000,
  hmacReplayWindowMs: 30_000,
} as const;

/** Headers used by the HMAC-signed demo-app control API (spec §4.3). */
export const CONTROL_HEADERS = {
  timestamp: 'x-phoenix-timestamp',
  nonce: 'x-phoenix-nonce',
  signature: 'x-phoenix-signature',
} as const;
/** Canonical string signed: `${timestamp}.${nonce}.${METHOD}.${path}.${sha256(body)}`. */
export const INGEST_TOKEN_HEADER = 'x-phoenix-ingest-token';

export const hindsightBankId = (applicationId: string): string =>
  `${DEFAULTS.memory.bankPrefix}${applicationId}`;
