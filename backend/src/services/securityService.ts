import {
  SECRET_NAMES,
  type SecretName,
  type SecretStatus,
  type SecurityStatus,
} from '@phoenix/shared';
import { EncryptedSecretModel, RedactionStatModel } from '../models/system';
import { verifyChain } from '../models/auditLog';
import { AppError } from '../middleware/errors';
import { maskSecret, type SecretVault } from '../security/secretVault';
import { rewrapAllSecrets, type RotationReport } from './keyRotationService';

export interface SecurityServiceDeps {
  vault: SecretVault;
  /** True when AI runs in deterministic fallback mode. */
  fallbackMode: () => boolean;
  /** True when the env file was loaded encrypted (dotenvx public key present). */
  envEncrypted: () => boolean;
  /** Plaintext env fallbacks for secrets not stored in the vault (never returned). */
  envSecrets?: Partial<Record<SecretName, string | undefined>>;
}

/**
 * Runtime secrets (Settings → Security Center). Values are envelope-encrypted with AAD
 * `encryptedsecrets:<docId>:value`; the API only ever returns masks.
 */
export class SecurityService {
  constructor(private readonly deps: SecurityServiceDeps) {}

  async status(): Promise<SecurityStatus> {
    const docs = await EncryptedSecretModel.find().lean();
    const byName = new Map(docs.map((d) => [d.name, d]));
    const secrets: SecretStatus[] = SECRET_NAMES.map((name) => {
      const d = byName.get(name);
      const envValue = this.deps.envSecrets?.[name];
      if (d) {
        return {
          name,
          configured: true,
          masked: d.masked ?? '••••',
          kid: d.kid ?? null,
          lastRotatedAt: d.lastRotatedAt ? d.lastRotatedAt.toISOString() : null,
        };
      }
      return {
        name,
        configured: Boolean(envValue),
        masked: envValue ? maskSecret(envValue) : null,
        kid: null,
        lastRotatedAt: null,
      };
    });
    const weekAgo = new Date(Date.now() - 7 * 24 * 3600_000).toISOString().slice(0, 10);
    const [last7, total, chain] = await Promise.all([
      RedactionStatModel.aggregate<{ n: number }>([{ $match: { day: { $gte: weekAgo } } }, { $group: { _id: null, n: { $sum: '$count' } } }]),
      RedactionStatModel.aggregate<{ n: number }>([{ $group: { _id: null, n: { $sum: '$count' } } }]),
      verifyChain(),
    ]);
    return {
      masterKeyLoaded: true,
      activeKid: this.deps.vault.activeKid,
      fallbackMode: this.deps.fallbackMode(),
      envEncrypted: this.deps.envEncrypted(),
      secrets,
      redactions: { last7Days: last7[0]?.n ?? 0, total: total[0]?.n ?? 0 },
      auditChainIntact: chain.intact,
    };
  }

  /** Stores (or replaces) a secret. Returns the masked status only. */
  async putSecret(name: SecretName, value: string, actor: string): Promise<SecretStatus> {
    const now = new Date();
    let doc = await EncryptedSecretModel.findOne({ name }).select('+valueEnc');
    doc ??= new EncryptedSecretModel({ name });
    doc.set('value', value);
    doc.masked = maskSecret(value);
    doc.kid = this.deps.vault.activeKid;
    doc.lastRotatedAt = now;
    doc.updatedBy = actor;
    await doc.save();
    return {
      name,
      configured: true,
      masked: doc.masked,
      kid: doc.kid,
      lastRotatedAt: now.toISOString(),
    };
  }

  /**
   * Decrypts a secret just in time for server-side use (AI provider calls, HMAC signing).
   * Falls back to the env value. Never cache or return the result to a client.
   */
  async getSecretValue(name: SecretName): Promise<string | undefined> {
    const doc = await EncryptedSecretModel.findOne({ name }).select('+valueEnc');
    if (doc?.hasEncryptedField('value')) return doc.decryptField('value') ?? undefined;
    return this.deps.envSecrets?.[name];
  }

  /**
   * Completes a KEK rotation: the operator deploys the new KEK as PHOENIX_MASTER_KEY (and the old
   * one as PHOENIX_PREVIOUS_MASTER_KEY); this re-wraps every DEK under it.
   */
  async rotate(newKid: string): Promise<RotationReport> {
    if (newKid !== this.deps.vault.activeKid) {
      throw new AppError(
        'VALIDATION_ERROR',
        `Active key id is ${this.deps.vault.activeKid}. Deploy the new KEK as PHOENIX_MASTER_KEY with PHOENIX_MASTER_KEY_ID=${newKid} first.`,
      );
    }
    return rewrapAllSecrets(this.deps.vault);
  }
}
