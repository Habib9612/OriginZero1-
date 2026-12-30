/**
 * SectionReveal & MountReveal
 *
 * Scroll-in fade + slide-up reveal wrapper for marketing sections (SectionReveal),
 * and mount-only subtle fade wrapper for dashboard views (MountReveal — no scroll triggers).
 * Always respects prefers-reduced-motion.
 *
 * Demo / Usage:
 *   <SectionReveal>
 *     <h2>Capabilities</h2>
 *   </SectionReveal>
 *
 *   <SectionReveal delay={0.08} stagger>
 *     <FeatureCard ... />
 *   </SectionReveal>
 *
 *   <MountReveal>
 *     <OverviewDashboard />
 *   </MountReveal>
 */
import type { ReactNode } from 'react';
import { motion } from 'motion/react';
import { cn } from '@/src/lib/utils';
import { usePrefersReducedMotion } from './useReducedMotion';

export interface SectionRevealProps {
  children: ReactNode;
  className?: string;
  /** Delay in seconds (e.g. 0.06 - 0.08 for card stagger) */
  delay?: number;
  /** Vertical slide distance in pixels (default 24) */
  y?: number;
  /** Duration in seconds (default 0.5) */
  duration?: number;
}

export function SectionReveal({
  children,
  className,
  delay = 0,
  y = 24,
  duration = 0.5,
}: SectionRevealProps) {
  const reduce = usePrefersReducedMotion();

  if (reduce) {
    return <div className={className}>{children}</div>;
  }

  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.12 }}
      transition={{ duration, delay, ease: [0.16, 1, 0.3, 1] }}
    >
      {children}
    </motion.div>
  );
}

export interface MountRevealProps {
  children: ReactNode;
  className?: string;
  delay?: number;
}

/**
 * Dashboard-safe reveal: animates subtly on mount only, never on scroll.
 */
export function MountReveal({ children, className, delay = 0 }: MountRevealProps) {
  const reduce = usePrefersReducedMotion();

  if (reduce) {
    return <div className={className}>{children}</div>;
  }

  return (
    <motion.div
      className={cn(className)}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, delay, ease: [0.16, 1, 0.3, 1] }}
    >
      {children}
    </motion.div>
  );
}
