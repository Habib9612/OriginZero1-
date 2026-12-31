/**
 * SettingsRow
 *
 * Cal.com-style two-column settings layout: label & description on the left,
 * controls on the right, separated by hairline rules without nested cards.
 */
import type { ReactNode } from 'react';
import { cn } from '@/src/lib/utils';

export interface SettingsRowProps {
  label: ReactNode;
  description?: ReactNode;
  htmlFor?: string;
  children: ReactNode;
  className?: string;
}

export function SettingsRow({
  label,
  description,
  htmlFor,
  children,
  className,
}: SettingsRowProps) {
  return (
    <div
      className={cn(
        'grid grid-cols-1 gap-3 border-b border-oz-line py-4 last:border-b-0 md:grid-cols-12 md:gap-6 md:py-5',
        className
      )}
    >
      <div className="md:col-span-5">
        {htmlFor ? (
          <label
            htmlFor={htmlFor}
            className="block text-sm font-semibold tracking-[-0.01em] text-oz-ink"
          >
            {label}
          </label>
        ) : (
          <div className="text-sm font-semibold tracking-[-0.01em] text-oz-ink">{label}</div>
        )}
        {description && (
          <p className="mt-1 mb-0 max-w-[44ch] text-xs leading-relaxed text-oz-muted">
            {description}
          </p>
        )}
      </div>
      <div className="flex min-w-0 flex-col justify-center md:col-span-7">{children}</div>
    </div>
  );
}

export interface SettingsSectionGroupProps {
  eyebrow?: string;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function SettingsSectionGroup({
  eyebrow,
  title,
  description,
  actions,
  children,
  className,
}: SettingsSectionGroupProps) {
  return (
    <section
      className={cn('rounded-none border border-oz-line bg-oz-white px-5 py-5 md:px-6', className)}
    >
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-oz-line pb-4">
        <div>
          {eyebrow && (
            <p className="m-0 mb-1 font-mono text-[10px] font-semibold tracking-[0.14em] text-oz-muted uppercase">
              {eyebrow}
            </p>
          )}
          <h2 className="m-0 text-base font-semibold tracking-[-0.02em] text-oz-ink">{title}</h2>
          {description && <p className="mt-1 mb-0 text-xs text-oz-muted">{description}</p>}
        </div>
        {actions && <div className="shrink-0">{actions}</div>}
      </header>
      <div>{children}</div>
    </section>
  );
}
