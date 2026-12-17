import type { Schema } from 'mongoose';

/** Removes internals from JSON and exposes `id` as a string. */
export function applyToJSON(schema: Schema, hidden: string[] = []): void {
  schema.set('toJSON', {
    virtuals: false,
    versionKey: false,
    transform(_doc: unknown, ret: Record<string, unknown>) {
      if (ret._id !== undefined) {
        ret.id = String(ret._id);
        delete ret._id;
      }
      for (const h of hidden) delete ret[h];
      return ret;
    },
  });
}

/** Converts a document (or lean object) into a plain JSON-safe DTO (ObjectIds → strings, Dates → ISO). */
export function toPlain<T = Record<string, unknown>>(doc: unknown): T {
  const asJson =
    doc && typeof (doc as { toJSON?: unknown }).toJSON === 'function'
      ? (doc as { toJSON(): unknown }).toJSON()
      : doc;
  return JSON.parse(JSON.stringify(asJson)) as T;
}

/** Lean object → DTO with `id`, dropping `_id`/`__v` (and optional hidden keys). */
export function leanToDto<T = Record<string, unknown>>(
  obj: Record<string, unknown>,
  hidden: string[] = [],
): T {
  const { _id, __v: _v, ...rest } = obj;
  for (const h of hidden) delete rest[h];
  return toPlain<T>({ id: String(_id), ...rest });
}
