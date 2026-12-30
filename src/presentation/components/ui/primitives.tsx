import * as DialogPrimitive from '@radix-ui/react-dialog';
import * as SwitchPrimitive from '@radix-ui/react-switch';
import { cva, type VariantProps } from 'class-variance-authority';
import { X } from 'lucide-react';
import * as React from 'react';
import { cn } from '@/presentation/lib/utils';

/* ===== BUTTON ===== */
const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-semibold transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-[0.985] disabled:pointer-events-none disabled:opacity-50 cursor-pointer select-none',
  {
    variants: {
      variant: {
        primary:
          'bg-[#16324F] text-white hover:bg-[#102D46] active:bg-[#0B2033] dark:bg-[#20A88A] dark:text-[#081822] dark:hover:bg-[#27BD9C] dark:active:bg-[#1B967B] shadow-xs',
        accent:
          'bg-[#137C66] text-white hover:bg-[#0F6855] active:bg-[#0C5747] dark:bg-[#20A88A] dark:text-[#081822] dark:hover:bg-[#27BD9C] dark:active:bg-[#1B967B] shadow-xs',
        secondary:
          'bg-[#DFF5EF] text-[#102D46] hover:bg-[#CBECE3] active:bg-[#BBE5DA] dark:bg-[#16324F] dark:text-[#DFF5EF] dark:hover:bg-[#1D4166]',
        outline:
          'border border-border bg-card text-foreground hover:bg-muted/70 hover:border-foreground/20 active:bg-muted',
        ghost: 'text-foreground hover:bg-muted/80 active:bg-muted',
        destructive:
          'bg-destructive text-destructive-foreground hover:bg-red-700 active:bg-red-800 shadow-xs',
        amber: 'bg-[#F4B942] text-[#102D46] hover:bg-[#E5AA32] active:bg-[#D49922] shadow-xs',
      },
      size: {
        sm: 'h-8 px-3 text-xs',
        md: 'h-9 px-4 text-sm',
        lg: 'h-11 px-5 text-sm',
        icon: 'h-9 w-9 p-0',
      },
    },
    defaultVariants: {
      variant: 'primary',
      size: 'md',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, type = 'button', ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  ),
);
Button.displayName = 'Button';

/* ===== CARD ===== */
export const Card = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        'rounded-xl border border-border bg-card text-card-foreground shadow-[var(--shadow-card)]',
        className,
      )}
      {...props}
    />
  ),
);
Card.displayName = 'Card';

export const CardHeader: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({
  className,
  ...props
}) => <div className={cn('flex flex-col gap-1 p-5 pb-3', className)} {...props} />;

export const CardTitle: React.FC<React.HTMLAttributes<HTMLHeadingElement>> = ({
  className,
  ...props
}) => (
  <h3
    className={cn('text-[15px] font-bold tracking-[-0.015em] text-foreground leading-snug', className)}
    {...props}
  />
);

export const CardDescription: React.FC<React.HTMLAttributes<HTMLParagraphElement>> = ({
  className,
  ...props
}) => <p className={cn('text-xs text-muted-foreground leading-relaxed', className)} {...props} />;

export const CardContent: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({
  className,
  ...props
}) => <div className={cn('p-5 pt-2', className)} {...props} />;

/* ===== FORM CONTROLS ===== */
export const Label: React.FC<React.LabelHTMLAttributes<HTMLLabelElement>> = ({
  className,
  ...props
}) => (
  <label
    className={cn('block text-xs font-semibold text-foreground/90 mb-1.5 tracking-[-0.005em]', className)}
    {...props}
  />
);

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      'flex h-10 sm:h-9 w-full rounded-lg border border-input bg-card px-3 py-1.5 text-sm text-foreground placeholder:text-muted-foreground/80 transition-colors hover:border-foreground/25 focus-visible:outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25 disabled:cursor-not-allowed disabled:opacity-50',
      className,
    )}
    {...props}
  />
));
Input.displayName = 'Input';

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn(
      'flex min-h-[88px] w-full rounded-lg border border-input bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground/80 transition-colors hover:border-foreground/25 focus-visible:outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25 disabled:cursor-not-allowed disabled:opacity-50',
      className,
    )}
    {...props}
  />
));
Textarea.displayName = 'Textarea';

export const Select = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(({ className, children, ...props }, ref) => (
  <select
    ref={ref}
    className={cn(
      'flex h-10 sm:h-9 w-full rounded-lg border border-input bg-card px-3 py-1.5 text-sm text-foreground transition-colors hover:border-foreground/25 focus-visible:outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25 disabled:cursor-not-allowed disabled:opacity-50',
      className,
    )}
    {...props}
  >
    {children}
  </select>
));
Select.displayName = 'Select';

/* ===== BADGE ===== */
const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap tracking-[0.005em] ring-1 ring-inset',
  {
    variants: {
      variant: {
        navy: 'bg-[#16324F] text-white ring-[#16324F] dark:bg-[#1F446B] dark:ring-[#2E5D8F]',
        teal: 'bg-[#DFF5EF] text-[#0D5847] ring-[#20A88A]/25 dark:bg-[#123D35] dark:text-[#6EE7CB] dark:ring-[#20A88A]/35',
        amber: 'bg-[#FEF3C7] text-[#854D0E] ring-[#F4B942]/40 dark:bg-[#453009] dark:text-[#F4B942] dark:ring-[#F4B942]/30',
        destructive:
          'bg-red-50 text-red-700 ring-red-600/20 dark:bg-red-950/80 dark:text-red-300 dark:ring-red-500/30',
        neutral: 'bg-muted text-muted-foreground ring-border',
        blue: 'bg-blue-50 text-blue-700 ring-blue-600/20 dark:bg-blue-950/80 dark:text-blue-300 dark:ring-blue-500/30',
      },
    },
    defaultVariants: {
      variant: 'neutral',
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export const Badge: React.FC<BadgeProps> = ({ className, variant, ...props }) => (
  <span className={cn(badgeVariants({ variant }), className)} {...props} />
);

/* ===== SWITCH ===== */
export const Switch: React.FC<{
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
}> = ({ checked, onCheckedChange, disabled, ariaLabel }) => (
  <SwitchPrimitive.Root
    checked={checked}
    onCheckedChange={onCheckedChange}
    disabled={disabled}
    aria-label={ariaLabel}
    className={cn(
      'inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50',
      checked ? 'bg-[#137C66] dark:bg-[#20A88A]' : 'bg-slate-300 dark:bg-slate-600',
    )}
  >
    <SwitchPrimitive.Thumb
      className={cn(
        'pointer-events-none block h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-150',
        checked ? 'translate-x-4' : 'translate-x-0',
      )}
    />
  </SwitchPrimitive.Root>
);

/* ===== MODAL DIALOG ===== */
export const Modal: React.FC<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  maxWidthClass?: string;
  children: React.ReactNode;
}> = ({ open, onOpenChange, title, description, maxWidthClass = 'max-w-lg', children }) => (
  <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="tf-animate-fade fixed inset-0 z-50 bg-[#0B1D2E]/55 backdrop-blur-[2px]" />
      <DialogPrimitive.Content
        className={cn(
          'tf-animate-dialog fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-h-[90vh] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-border bg-card p-6 shadow-[var(--shadow-modal)]',
          maxWidthClass,
        )}
      >
        <div className="flex items-start justify-between gap-4 pb-4 mb-4 border-b border-border/70">
          <div className="min-w-0">
            <DialogPrimitive.Title className="text-lg font-bold tracking-[-0.015em] text-foreground leading-snug">
              {title}
            </DialogPrimitive.Title>
            {description && (
              <DialogPrimitive.Description className="text-xs text-muted-foreground mt-1 leading-relaxed">
                {description}
              </DialogPrimitive.Description>
            )}
          </div>
          <DialogPrimitive.Close asChild>
            <button
              type="button"
              aria-label="Tutup dialog"
              className="h-8 w-8 -mr-1 -mt-1 shrink-0 inline-flex items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </DialogPrimitive.Close>
        </div>
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>
);
