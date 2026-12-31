/**
 * OriginZero Reflex Core — HTTP routes (`/api/v1/orc`).
 *
 * Gated by ORIGINZERO_ORC_ENABLED (default off).
 * Cycle endpoint is recommendation-only; dryRun defaults true.
 */
import {type NextFunction, type Request, type RequestHandler, type Response, Router} from 'express';
import type {TenantContext} from '../../types.ts';
import {isOrcEnabled, runOrcCycle} from './conductor.ts';
import {ORC_CONDUCTOR_VERSION, type OrcGoal} from './types.ts';
import {buildOrcSnapshot, resolveTrainingCapabilities} from './snapshotBuilder.ts';

type RequestWithTenant = Request & {tenant?: TenantContext};

const GOALS: readonly OrcGoal[] = [
  'improve_verified_coverage',
  'reduce_contradictions',
  'emit_training_data',
  'improve_model_eval',
  'reduce_retrieval_cost',
  'balanced',
] as const;

function getTenantId(req: RequestWithTenant): string {
  const t = req.tenant;
  return String(t?.orgId || t?.tenantId || '').trim();
}

function wrapAsync(
  fn: (req: RequestWithTenant, res: Response) => Promise<void>
): RequestHandler {
  return (req, res, next: NextFunction) => {
    void fn(req as RequestWithTenant, res).catch(next);
  };
}

function requireOrcEnabled(req: Request, res: Response, next: NextFunction): void {
  if (!isOrcEnabled()) {
    if (req.method === 'GET' && (req.path === '/status' || req.path.endsWith('/status'))) {
      return next();
    }
    res.status(503).json({
      error: 'OriginZero Reflex Core is disabled. Set ORIGINZERO_ORC_ENABLED=true to enable.',
      code: 'ORC_DISABLED',
      enabled: false,
      conductorVersion: ORC_CONDUCTOR_VERSION,
    });
    return;
  }
  next();
}

export function createOrcRouter(): Router {
  const router = Router();
  router.use(requireOrcEnabled);

  router.get(
    '/status',
    wrapAsync(async (_req, res) => {
      const caps = resolveTrainingCapabilities();
      res.json({
        enabled: isOrcEnabled(),
        conductorVersion: ORC_CONDUCTOR_VERSION,
        dryRunDefault: true,
        goals: GOALS,
        actions: [
          'NOOP',
          'RETRIEVE_FOR_GAPS',
          'VERIFY_CLAIMS',
          'EMIT_CLAIM_BACKED_DATASET',
          'EVAL_MODEL',
          'DISTILL_OR_FINETUNE',
          'BLOCK_OR_REVIEW',
        ],
        capabilities: caps,
        note: 'Cycle returns recommendations only; no automatic mutations in ORC v1.',
      });
    })
  );

  router.post(
    '/cycle',
    wrapAsync(async (req, res) => {
      const tenantId = getTenantId(req);
      if (!tenantId) {
        res.status(401).json({error: 'Authentication required.', code: 'UNAUTHORIZED'});
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const goalRaw = typeof body.goal === 'string' ? body.goal : 'balanced';
      const goal = (GOALS as readonly string[]).includes(goalRaw) ? (goalRaw as OrcGoal) : 'balanced';

      const dryRun = body.dryRun === false ? false : true;
      const snapIn = (body.snapshot ?? {}) as Record<string, unknown>;
      const caps = resolveTrainingCapabilities();

      const snapshot = buildOrcSnapshot({
        tenantId,
        domainKey: typeof snapIn.domainKey === 'string' ? snapIn.domainKey : null,
        verifiedMass: snapIn.verifiedMass as number | undefined,
        contradictionMass: snapIn.contradictionMass as number | undefined,
        trainingRiskFraction: snapIn.trainingRiskFraction as number | undefined,
        recentCostUnits: snapIn.recentCostUnits as number | undefined,
        lastEvalDelta: snapIn.lastEvalDelta as number | null | undefined,
        eligibleClaimBackedCount: snapIn.eligibleClaimBackedCount as number | undefined,
        unverifiedHighImpactCount: snapIn.unverifiedHighImpactCount as number | undefined,
        finetuningAvailable:
          snapIn.finetuningAvailable !== undefined
            ? Boolean(snapIn.finetuningAvailable)
            : caps.finetuningAvailable,
        distillationAvailable:
          snapIn.distillationAvailable !== undefined
            ? Boolean(snapIn.distillationAvailable)
            : caps.distillationAvailable,
      });

      const result = runOrcCycle({
        goal,
        snapshot,
        dryRun,
        maxRecommendations:
          body.maxRecommendations !== undefined ? Number(body.maxRecommendations) : 5,
      });

      res.json({
        result,
        execution: {
          mode: 'recommend_only',
          enqueued: false,
          message:
            'ORC v1 does not enqueue side effects. Use result.selected to drive workers explicitly.',
        },
      });
    })
  );

  return router;
}
