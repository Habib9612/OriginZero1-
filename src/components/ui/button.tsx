import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/src/lib/utils';

export const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-none font-semibold whitespace-nowrap transition-all duration-150 outline-none select-none focus-visible:ring-2 focus-visible:ring-oz-indigo focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-[0.985] disabled:pointer-events-none disabled:opacity-50 cursor-pointer',
  {
    variants: {
      variant: {
        default: 'bg-oz-ink text-oz-white hover:bg-oz-indigo',
        accent: 'bg-oz-indigo text-oz-white hover:bg-oz-indigo-hover',
        inverse: 'bg-oz-white text-oz-ink hover:bg-oz-stone',
        outline: 'border border-oz-line bg-oz-white text-oz-ink hover:bg-oz-stone/50 hover:border-oz-ink',
        outlineDark: 'border border-oz-white/30 bg-oz-ink text-oz-white hover:border-oz-lime hover:text-oz-lime',
        secondary: 'border border-oz-line bg-oz-mist text-oz-ink hover:bg-oz-stone',
        ghost: 'text-oz-muted hover:text-oz-ink hover:bg-oz-stone/50',
        link: 'text-oz-indigo hover:underline underline-offset-4',
      },
      size: {
        sm: 'h-8 px-3 text-xs',
        default: 'h-9 px-4 text-sm',
        lg: 'h-10 px-5 text-sm',
        xl: 'h-11 px-6 text-[0.95rem]',
        icon: 'size-9',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export function Button({ className, variant, size, ...props }: ButtonProps) {
  return (
    <button
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}
