import type { Model } from 'mongoose';
import { DEFAULTS, type Paginated } from '@phoenix/shared';

export interface PageQuery {
  page?: number;
  limit?: number;
}

export function normalisePage(q: PageQuery): { page: number; limit: number; skip: number } {
  const page = Math.max(1, Math.floor(q.page ?? 1));
  const limit = Math.min(DEFAULTS.pagination.maxLimit, Math.max(1, Math.floor(q.limit ?? DEFAULTS.pagination.defaultLimit)));
  return { page, limit, skip: (page - 1) * limit };
}

/** Offset pagination over a Mongoose model with a lean → DTO mapper. */
export async function paginate<TOut>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- generic over any model
  model: Model<any>,
  filter: Record<string, unknown>,
  q: PageQuery,
  map: (doc: Record<string, unknown>) => TOut,
  sort: Record<string, 1 | -1 | { $meta: 'textScore' }> = { createdAt: -1 },
  projection?: Record<string, unknown>,
): Promise<Paginated<TOut>> {
  const { page, limit, skip } = normalisePage(q);
  const [docs, total] = await Promise.all([
    model.find(filter, projection).sort(sort).skip(skip).limit(limit).lean(),
    model.countDocuments(filter),
  ]);
  return {
    items: (docs as Record<string, unknown>[]).map(map),
    page,
    limit,
    total,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}
