/**
 * Mongoose plugin: transparent field encryption via SecretVault (spec §4.2).
 *
 * For each field `f` the plugin adds:
 * - a persisted path `fEnc` (the envelope; `select: false`, stripped from toJSON),
 * - a write-only virtual `f`: assigning plaintext queues it; it is encrypted on save
 *   with AAD `collection:docId:f`. Reading the virtual always returns undefined.
 * - `doc.decryptField(f)` decrypts just in time (load the doc with `.select('+fEnc')`).
 */
import { Schema, type Document } from 'mongoose';
import { buildAad, getVault, type SecretVault } from './secretVault';

export interface EncryptedFieldOptions {
  fields: string[];
  collection: string;
  /** Override the vault (tests). Defaults to the process-wide vault. */
  vault?: () => SecretVault;
}

export interface EncryptedFieldMethods {
  decryptField(field: string): string | null;
  hasEncryptedField(field: string): boolean;
}

const PENDING = '__phoenixPendingSecrets';

export const encPath = (field: string): string => `${field}Enc`;

type Locals = Record<string, unknown> & { [PENDING]?: Map<string, string | null> };

export function encryptedField(schema: Schema, opts: EncryptedFieldOptions): void {
  const vault = opts.vault ?? getVault;

  for (const field of opts.fields) {
    schema.add({ [encPath(field)]: { type: Schema.Types.Mixed, default: null, select: false } });
    schema
      .virtual(field)
      .get(() => undefined)
      .set(function (this: Document, value: string | null | undefined) {
        const locals = this.$locals as Locals;
        locals[PENDING] ??= new Map();
        locals[PENDING].set(field, value ?? null);
      });
  }

  schema.pre('save', function (this: Document) {
    const pending = (this.$locals as Locals)[PENDING];
    if (!pending || pending.size === 0) return;
    for (const [field, plain] of pending) {
      const value = plain
        ? vault().encrypt(plain, buildAad(opts.collection, String(this._id), field))
        : null;
      this.set(encPath(field), value);
      this.markModified(encPath(field));
    }
    pending.clear();
  });

  schema.method('decryptField', function (this: Document, field: string): string | null {
    if (!opts.fields.includes(field)) throw new Error(`Field ${field} is not encrypted`);
    const envelope: unknown = this.get(encPath(field));
    if (!envelope) return null;
    return vault().decrypt(envelope, buildAad(opts.collection, String(this._id), field));
  });

  schema.method('hasEncryptedField', function (this: Document, field: string): boolean {
    return Boolean(this.get(encPath(field)));
  });

  const prev = (schema.get('toJSON') ?? {}) as Record<string, unknown>;
  const prevTransform = prev.transform;
  schema.set('toJSON', {
    ...prev,
    transform(doc: unknown, ret: Record<string, unknown>, options: unknown) {
      for (const field of opts.fields) {
        delete ret[encPath(field)];
        delete ret[field];
      }
      return typeof prevTransform === 'function'
        ? (prevTransform as (d: unknown, r: unknown, o: unknown) => unknown)(doc, ret, options)
        : ret;
    },
  });
}
