import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from '@/lib/utils';

/** BUTTON — rectangular, 4px radius, flat fill, no lift. */
const buttonVariants = cva(
  'tap-area inline-flex items-center justify-center gap-[7px] whitespace-nowrap rounded-sm text-[length:var(--text-control)] leading-5 font-semibold ring-offset-background transition-colors duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0 [&>svg]:!mx-0',
  {
    variants: {
      variant: {
        default:
          'bg-primary text-primary-foreground hover:bg-primary/90 active:bg-primary/80',
        destructive:
          'bg-destructive text-destructive-foreground hover:bg-destructive/90 active:bg-destructive/80',
        secondary:
          'bg-transparent text-foreground border border-[hsl(var(--track))] hover:bg-surface-hover hover:border-muted-foreground',
        outline:
          'bg-transparent text-foreground border border-[hsl(var(--track))] hover:bg-surface-hover hover:border-muted-foreground',
        ghost:
          'bg-transparent text-muted-foreground hover:bg-surface-hover hover:text-foreground',
        link: 'text-primary underline-offset-2 hover:underline p-0 h-auto',
      },
      size: {
        default: 'h-[38px] px-3.5',
        sm: 'h-[34px] px-3',
        lg: 'h-11 px-5',
        icon: 'h-[38px] w-[38px] p-0',
        'icon-sm': 'h-[34px] w-[34px] p-0',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    );
  },
);
Button.displayName = 'Button';

export { Button, buttonVariants };
