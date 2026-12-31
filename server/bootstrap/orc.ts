/**
 * OriginZero Bootstrap — Reflex Core (ORC) router.
 * Additive, feature-flagged (ORIGINZERO_ORC_ENABLED=false by default).
 * Wires VerificationService when available so POST /cycle can use autoSnapshot.
 */
import type {Router} from 'express';
import {createGieServices} from './gie.ts';
import {createOrcRouter} from '../intelligence/orc/routes.ts';

export function createOrcMountedRouter(): {router: Router} {
  let verificationService;
  try {
    verificationService = createGieServices().verificationService;
  } catch {
    verificationService = undefined;
  }
  return {router: createOrcRouter({verificationService})};
}
