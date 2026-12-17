import { createContext, useContext } from 'react';
import {
  hasPermission,
  roleAtLeast,
  type LoginInput,
  type Permission,
  type RegisterInput,
  type Role,
  type User,
} from '@phoenix/shared';

export type AuthStatus = 'loading' | 'authenticated' | 'anonymous';

export interface AuthContextValue {
  status: AuthStatus;
  user: User | null;
  login: (input: LoginInput) => Promise<User>;
  register: (input: RegisterInput) => Promise<User>;
  logout: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

/** UI-only permission check (the backend enforces). */
export function useCan(permission: Permission): boolean {
  const { user } = useAuth();
  return user ? hasPermission(user.role, permission) : false;
}

export function useRoleAtLeast(role: Role): boolean {
  const { user } = useAuth();
  return user ? roleAtLeast(user.role, role) : false;
}
