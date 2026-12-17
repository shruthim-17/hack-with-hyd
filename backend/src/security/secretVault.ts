/**
 * SecretVault: AES-256-GCM envelope encryption (spec §4.2).
 *
 * - Each secret gets a fresh random 256-bit Data Encryption Key (DEK) and a fresh 96-bit IV.
 * - The DEK is wrapped (AES-256-GCM) by the Key Encryption Key (KEK) from PHOENIX_MASTER_KEY.
 * - AAD = `collection:docId:field` binds ciphertext to its record, so it cannot be swapped.
 * - `kid` versions the KEK. The previous KEK is accepted for decryption until rotation completes.
 *
 * This is the ONLY module allowed to decrypt secrets. Plaintext is never cached.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { encryptedEnvelopeSchema, type EncryptedEnvelope } from '@phoenix/shared';

const ALG = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

export interface KekMaterial {
  kid: string;
  key: Buffer;
}

export interface SecretVaultOptions {
  active: KekMaterial;
  previous?: KekMaterial | undefined;
}

export class VaultError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VaultError';
  }
}

/** Builds the AAD string for a record field: `collection:docId:field`. */
export function buildAad(collection: string, docId: string, field: string): string {
  return `${collection}:${docId}:${field}`;
}

function gcmEncrypt(key: Buffer, plaintext: Buffer, aad: Buffer) {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALG, key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(aad);
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return { iv, ct, tag: cipher.getAuthTag() };
}

function gcmDecrypt(key: Buffer, iv: Buffer, ct: Buffer, tag: Buffer, aad: Buffer): Buffer {
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new VaultError('Malformed envelope');
  const decipher = createDecipheriv(ALG, key, iv, { authTagLength: TAG_BYTES });
  decipher.setAAD(aad);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

export class SecretVault {
  private readonly active: KekMaterial;
  private readonly previous: KekMaterial | undefined;

  constructor(opts: SecretVaultOptions) {
    for (const k of [opts.active, opts.previous]) {
      if (k && k.key.length !== KEY_BYTES) throw new VaultError('KEK must be 32 bytes');
    }
    if (opts.previous && opts.previous.kid === opts.active.kid) {
      throw new VaultError('Previous KEK must have a different kid');
    }
    this.active = { kid: opts.active.kid, key: Buffer.from(opts.active.key) };
    this.previous = opts.previous
      ? { kid: opts.previous.kid, key: Buffer.from(opts.previous.key) }
      : undefined;
  }

  static fromEnv(env: {
    PHOENIX_MASTER_KEY: string;
    PHOENIX_MASTER_KEY_ID: string;
    PHOENIX_PREVIOUS_MASTER_KEY?: string | undefined;
    PHOENIX_PREVIOUS_MASTER_KEY_ID?: string | undefined;
  }): SecretVault {
    const previous =
      env.PHOENIX_PREVIOUS_MASTER_KEY && env.PHOENIX_PREVIOUS_MASTER_KEY_ID
        ? {
            kid: env.PHOENIX_PREVIOUS_MASTER_KEY_ID,
            key: Buffer.from(env.PHOENIX_PREVIOUS_MASTER_KEY, 'base64'),
          }
        : undefined;
    return new SecretVault({
      active: { kid: env.PHOENIX_MASTER_KEY_ID, key: Buffer.from(env.PHOENIX_MASTER_KEY, 'base64') },
      previous,
    });
  }

  get activeKid(): string {
    return this.active.kid;
  }

  get hasPreviousKey(): boolean {
    return this.previous !== undefined;
  }

  private kekFor(kid: string): KekMaterial {
    if (kid === this.active.kid) return this.active;
    if (this.previous && kid === this.previous.kid) return this.previous;
    throw new VaultError(`Unknown key id ${kid}`);
  }

  private wrapDek(dek: Buffer, kek: KekMaterial): string {
    const { iv, ct, tag } = gcmEncrypt(kek.key, dek, Buffer.from(`dek:${kek.kid}`, 'utf8'));
    return Buffer.concat([iv, tag, ct]).toString('base64');
  }

  private unwrapDek(wrapped: string, kek: KekMaterial): Buffer {
    const raw = Buffer.from(wrapped, 'base64');
    if (raw.length !== IV_BYTES + TAG_BYTES + KEY_BYTES) throw new VaultError('Malformed DEK');
    return gcmDecrypt(
      kek.key,
      raw.subarray(0, IV_BYTES),
      raw.subarray(IV_BYTES + TAG_BYTES),
      raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES),
      Buffer.from(`dek:${kek.kid}`, 'utf8'),
    );
  }

  encrypt(plaintext: string, aad: string): EncryptedEnvelope {
    const dek = randomBytes(KEY_BYTES);
    try {
      const { iv, ct, tag } = gcmEncrypt(dek, Buffer.from(plaintext, 'utf8'), Buffer.from(aad));
      return {
        v: 1,
        kid: this.active.kid,
        alg: 'AES-256-GCM',
        iv: iv.toString('base64'),
        tag: tag.toString('base64'),
        ct: ct.toString('base64'),
        wrappedDek: this.wrapDek(dek, this.active),
      };
    } finally {
      dek.fill(0);
    }
  }

  /** Decrypts just in time. Throws VaultError on tamper (ciphertext, tag, DEK or AAD). */
  decrypt(envelope: unknown, aad: string): string {
    const parsed = encryptedEnvelopeSchema.safeParse(envelope);
    if (!parsed.success) throw new VaultError('Malformed envelope');
    const env = parsed.data;
    let dek: Buffer | undefined;
    try {
      dek = this.unwrapDek(env.wrappedDek, this.kekFor(env.kid));
      return gcmDecrypt(
        dek,
        Buffer.from(env.iv, 'base64'),
        Buffer.from(env.ct, 'base64'),
        Buffer.from(env.tag, 'base64'),
        Buffer.from(aad),
      ).toString('utf8');
    } catch (e) {
      if (e instanceof VaultError) throw e;
      throw new VaultError('Decryption failed (tampered or wrong context)');
    } finally {
      dek?.fill(0);
    }
  }

  /** True if the envelope is wrapped by a KEK other than the active one. */
  needsRewrap(envelope: EncryptedEnvelope): boolean {
    return envelope.kid !== this.active.kid;
  }

  /**
   * Re-wraps the DEK under the active KEK without touching the ciphertext (key rotation).
   * The secret's plaintext is never produced.
   */
  rewrap(envelope: unknown): EncryptedEnvelope {
    const parsed = encryptedEnvelopeSchema.safeParse(envelope);
    if (!parsed.success) throw new VaultError('Malformed envelope');
    const env = parsed.data;
    if (env.kid === this.active.kid) return env;
    let dek: Buffer | undefined;
    try {
      dek = this.unwrapDek(env.wrappedDek, this.kekFor(env.kid));
      return { ...env, kid: this.active.kid, wrappedDek: this.wrapDek(dek, this.active) };
    } catch (e) {
      if (e instanceof VaultError) throw e;
      throw new VaultError('Re-wrap failed');
    } finally {
      dek?.fill(0);
    }
  }
}

/** Masks a secret for display: `sk-…a9F2`. Short values are fully masked. */
export function maskSecret(value: string | null | undefined): string | null {
  if (!value) return null;
  if (value.length <= 8) return '••••';
  const dash = value.indexOf('-');
  const underscore = value.indexOf('_');
  const sep = [dash, underscore].filter((i) => i > 0 && i <= 4).sort((a, b) => a - b)[0];
  const prefix = sep !== undefined ? value.slice(0, sep + 1) : value.slice(0, 2);
  return `${prefix}…${value.slice(-4)}`;
}

let registered: SecretVault | undefined;
/** Process-wide vault used by the `encryptedField()` plugin. Set once at boot. */
export function setVault(vault: SecretVault): void {
  registered = vault;
}
export function getVault(): SecretVault {
  if (!registered) throw new VaultError('SecretVault not initialised');
  return registered;
}
