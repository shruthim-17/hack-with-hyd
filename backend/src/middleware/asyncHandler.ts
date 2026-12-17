import type { NextFunction, Request, RequestHandler, Response } from 'express';

/** Express 5 forwards rejected promises already; this keeps handler typing uniform. */
export const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    fn(req, res, next).catch(next);
  };
