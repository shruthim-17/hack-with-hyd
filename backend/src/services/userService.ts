import type { Paginated, Role, User } from '@phoenix/shared';
import { UserModel } from '../models/user';
import { AppError, notFound } from '../middleware/errors';
import { toUserDto } from './authService';
import { paginate, type PageQuery } from './pagination';

export class UserService {
  list(q: PageQuery & { role?: Role }): Promise<Paginated<User>> {
    return paginate(UserModel, q.role ? { role: q.role } : {}, q, toUserDto, { createdAt: 1 });
  }

  /** Changes a role. Refuses to demote the last ADMIN or to change your own role. */
  async updateRole(id: string, role: Role, actorId: string): Promise<{ user: User; previousRole: Role }> {
    if (id === actorId) throw new AppError('FORBIDDEN', 'You cannot change your own role');
    const current = await UserModel.findById(id).lean();
    if (!current) throw notFound('User');
    if (current.role === 'ADMIN' && role !== 'ADMIN') {
      const admins = await UserModel.countDocuments({ role: 'ADMIN' });
      if (admins <= 1) throw new AppError('CONFLICT', 'Cannot demote the last admin');
    }
    const updated = await UserModel.findOneAndUpdate({ _id: id }, { $set: { role } }, { returnDocument: 'after' }).lean();
    if (!updated) throw notFound('User');
    return { user: toUserDto(updated as unknown as Record<string, unknown>), previousRole: current.role };
  }
}
