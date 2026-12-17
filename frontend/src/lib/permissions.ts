import { roleAtLeast, type Approval } from '@phoenix/shared';
import { useAuth } from '@/app/authContext';

/** True if the signed-in user may decide this approval (UI only; backend re-checks). */
export function useCanDecide(approval: Pick<Approval, 'status' | 'requiredRole'>): boolean {
  const { user } = useAuth();
  if (!user || approval.status !== 'PENDING') return false;
  if (user.role === 'VIEWER') return false;
  return roleAtLeast(user.role, approval.requiredRole);
}
