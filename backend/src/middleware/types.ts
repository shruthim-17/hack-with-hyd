import type { Role } from '@phoenix/shared';

export interface AuthUser {
  id: string;
  role: Role;
  name: string;
}

declare module 'express-serve-static-core' {
  interface Request {
    /** Set by the requestId middleware. */
    requestId: string;
    /** Set by `authenticate`. */
    user?: AuthUser;
  }
}
