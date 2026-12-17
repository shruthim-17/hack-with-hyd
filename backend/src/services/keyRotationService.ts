/**
 * Re-wraps every stored DEK under the active KEK (spec §4.2 key rotation). Ciphertexts are not
 * touched and plaintext is never produced. Used by POST /security/rotate and scripts/rotate-keys.
 */
import type { Model } from 'mongoose';
import { encryptedEnvelopeSchema } from '@phoenix/shared';
import { ApplicationModel } from '../models/application';
import { ConfigSnapshotModel } from '../models/monitoring';
import { EncryptedSecretModel } from '../models/system';
import { encPath } from '../security/encryptedField';
import type { SecretVault } from '../security/secretVault';

export interface RotationReport {
  activeKid: string;
  rewrapped: number;
  alreadyCurrent: number;
  failed: number;
  byCollection: Record<string, number>;
}

const TARGETS: { name: string; field: string; model: () => Model<unknown> }[] = [
  { name: 'encryptedsecrets', field: 'value', model: () => EncryptedSecretModel as unknown as Model<unknown> },
  { name: 'applications', field: 'authHeaderValue', model: () => ApplicationModel as unknown as Model<unknown> },
  { name: 'configsnapshots', field: 'content', model: () => ConfigSnapshotModel as unknown as Model<unknown> },
];

export async function rewrapAllSecrets(vault: SecretVault): Promise<RotationReport> {
  const report: RotationReport = { activeKid: vault.activeKid, rewrapped: 0, alreadyCurrent: 0, failed: 0, byCollection: {} };
  for (const t of TARGETS) {
    const path = encPath(t.field);
    const model = t.model();
    let count = 0;
    const cursor = model
      .find({ [path]: { $ne: null } })
      .select(`+${path}`)
      .lean()
      .cursor();
    for await (const raw of cursor) {
      const doc = raw as Record<string, unknown>;
      const parsed = encryptedEnvelopeSchema.safeParse(doc[path]);
      if (!parsed.success) {
        report.failed += 1;
        continue;
      }
      if (!vault.needsRewrap(parsed.data)) {
        report.alreadyCurrent += 1;
        continue;
      }
      try {
        const next = vault.rewrap(parsed.data);
        // Compare-and-set on the old wrappedDek so a concurrent write is never clobbered.
        const res = await model.updateOne(
          { _id: doc._id, [`${path}.wrappedDek`]: parsed.data.wrappedDek },
          { $set: { [path]: next, ...(t.name === 'encryptedsecrets' ? { kid: next.kid, lastRotatedAt: new Date() } : {}) } },
        );
        if (res.modifiedCount === 1) {
          report.rewrapped += 1;
          count += 1;
        }
      } catch {
        report.failed += 1;
      }
    }
    report.byCollection[t.name] = count;
  }
  return report;
}
