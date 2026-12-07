import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/src/lib/utils';

export const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-full font-medium whitespace-nowrap transition-all duration-150 outline-none select-none focus-visible:ring-2 focus-visible:ring-[#111111] focus-visible:ring-offset-2 focus-visible:ring-offset-[#FFFFFF] active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        default: 'bg-[#111111] text-[#FFFFFF] hover:opacity-90',
        inverse: 'bg-[#111111] text-[#FFFFFF] hover:opacity-90',
        outline: 'border border-[#EAEAEA] bg-[#FFFFFF] text-[#111111] hover:border-[#111111]',
        secondary: 'border border-[#EAEAEA] bg-[#FFFFFF] text-[#111111] hover:border-[#111111]',
        ghost: 'text-[#6B7280] hover:text-[#111111]',
      },
      size: {
        sm: 'h-8 px-3.5 text-xs',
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
