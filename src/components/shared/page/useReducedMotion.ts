/**
 * usePrefersReducedMotion
 *
 * Returns true when the user has enabled prefers-reduced-motion in their OS/browser.
 * Backed by motion/react's useReducedMotion() with SSR-safe default.
 *
 * Usage:
 *   const reduce = usePrefersReducedMotion();
 *   <motion.div animate={reduce ? undefined : { y: 0 }} />
 */
import { useReducedMotion as useMotionReducedMotion } from 'motion/react';

export function usePrefersReducedMotion(): boolean {
  return Boolean(useMotionReducedMotion());
}
