/**
 * OriginZero — Per-Tenant Onboarding Checklist Router (`/api/model-intelligence/onboarding`).
 *
 * Strictly uses authenticated `req.tenant.tenantId` (never trusting request bodies).
 */
import express, {type NextFunction, type Request, type Response} from 'express';
import type {TenantContext} from '../../types.ts';
import type {OnboardingStore} from './onboardingStore.ts';

interface RequestWithTenant extends Request {
  tenant?: TenantContext;
}

type Middleware = (req: Request, res: Response, next: NextFunction) => void;

function resolveTenant(req: RequestWithTenant): TenantContext {
  if (!req.tenant?.tenantId) {
    const err = new Error('Authentication required.') as Error & {statusCode?: number; code?: string};
    err.statusCode = 401;
    err.code = 'AUTH_REQUIRED';
    throw err;
  }
  return req.tenant;
}

function sendSafeError(res: Response, err: unknown, fallbackCode: string, fallbackMessage: string) {
  const status = typeof (err as any)?.statusCode === 'number' ? (err as any).statusCode : 500;
  const message =
    status >= 500
      ? fallbackMessage
      : err instanceof Error
        ? err.message
        : fallbackMessage;
  const code = typeof (err as any)?.code === 'string' ? (err as any).code : fallbackCode;
  return res.status(status).json({error: message, code});
}

export function createOnboardingRouter(
  store: OnboardingStore,
  options?: {
    beforeRead?: Middleware;
    beforeMutate?: Middleware;
  }
): express.Router {
  const router = express.Router();
  const readGuard: Middleware = options?.beforeRead ?? ((_req, _res, next) => next());
  const mutateGuard: Middleware = options?.beforeMutate ?? ((_req, _res, next) => next());

  router.get('/onboarding', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const state = await store.getOnboardingState(tenant.tenantId);
      return res.json(state);
    } catch (err) {
      return sendSafeError(res, err, 'ONBOARDING_READ_ERROR', 'Unable to load onboarding state.');
    }
  });

  router.post('/onboarding/dismiss', mutateGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const result = await store.dismissOnboarding(tenant.tenantId);
      return res.json(result);
    } catch (err) {
      return sendSafeError(
        res,
        err,
        'ONBOARDING_DISMISS_ERROR',
        'Unable to dismiss onboarding checklist.'
      );
    }
  });

  return router;
}
