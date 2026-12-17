import type { Role } from './enums';

/** Permission matrix (spec §5). Enforced by backend middleware; frontend only hides controls. */
export const PERMISSIONS = [
  'users:manage',
  'apps:manage',
  'config:manage',
  'incidents:read',
  'incidents:write',
  'ai:investigate',
  'approvals:decide',
  'memory:read',
  'feedback:write',
  'simulation:run',
  'secrets:manage',
  'audit:read',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  ADMIN: PERMISSIONS,
  DEVOPS: [
    'incidents:read',
    'incidents:write',
    'ai:investigate',
    'approvals:decide',
    'memory:read',
    'feedback:write',
    'simulation:run',
    'audit:read',
  ],
  VIEWER: ['incidents:read', 'memory:read', 'audit:read'],
};

export const hasPermission = (role: Role, permission: Permission): boolean =>
  ROLE_PERMISSIONS[role].includes(permission);
