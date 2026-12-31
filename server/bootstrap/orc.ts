/**
 * OriginZero Bootstrap — Reflex Core (ORC) router.
 * Additive, feature-flagged (ORIGINZERO_ORC_ENABLED=false by default).
 */
import type {Router} from 'express';
import {createOrcRouter} from '../intelligence/orc/routes.ts';

export function createOrcMountedRouter(): {router: Router} {
  return {router: createOrcRouter()};
}
