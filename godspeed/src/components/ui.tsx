/** GODSPEED design-system primitives (shadcn/ui-style: Radix where behaviour matters, Tailwind for styling). */
import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import * as TabsPrimitive from '@radix-ui/react-tabs';
import * as SwitchPrimitive from '@radix-ui/react-switch';
import { cva, type VariantProps } from 'class-variance-authority';
import { X, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

/* ------------------------------- Button ------------------------------- */

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl text-sm font-medium transition-all duration-150 disabled:pointer-events-none disabled:opacity-45 select-none [&_svg]:size-4 [&_svg]:shrink-0 active:scale-[0.98]',
  {
    variants: {
      variant: {
        primary: 'bg-accent text-[#06101f] hover:bg-accent-strong shadow-[0_0_0_1px_rgb(255_255_255/0.12)_inset,0_6px_20px_-8px_var(--color-accent)]',
        secondary: 'bg-surface-2 text-text border border-line hover:border-line-2 hover:bg-[#1d2738]',
        ghost: 'text-muted hover:text-text hover:bg-surface-2',
        outline: 'border border-line text-text hover:border-accent/60 hover:bg-accent-soft',
        danger: 'bg-danger/12 text-danger border border-danger/30 hover:bg-danger/20',
        link: 'text-accent underline-offset-4 hover:underline px-0',
      },
      size: {
        sm: 'h-8 px-3 text-[13px]',
        md: 'h-10 px-4',
        lg: 'h-12 px-5 text-base',
        icon: 'h-9 w-9',
        iconSm: 'h-7 w-7 rounded-lg',
      },
    },
    defaultVariants: { variant: 'secondary', size: 'md' },
  },
);

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, type = 'button', ...props }, ref) => (
  <button ref={ref} type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />
));
Button.displayName = 'Button';

/* -------------------------------- Card -------------------------------- */

export function Card({ className, glow, ...props }: React.HTMLAttributes<HTMLDivElement> & { glow?: boolean }) {
  return (
    <div
      className={cn(
        'relative rounded-2xl border border-line bg-gradient-to-b from-[#121a27] to-[#0e141e] shadow-card',
        glow && 'border-accent/35 shadow-glow',
        className,
      )}
      {...props}
    />
  );
}

export function CardHeader({ title, icon: Icon, action, subtitle, className }: { title: React.ReactNode; icon?: LucideIcon; action?: React.ReactNode; subtitle?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('flex items-start justify-between gap-3 px-4 pt-4 pb-2 sm:px-5', className)}>
      <div className="min-w-0">
        <div className="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.08em] text-muted">
          {Icon && <Icon className="size-4 text-accent" />}
          <span className="truncate">{title}</span>
        </div>
        {subtitle && <div className="mt-1 text-sm text-faint">{subtitle}</div>}
      </div>
      {action}
    </div>
  );
}

export function CardBody({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('px-4 pb-4 sm:px-5 sm:pb-5', className)} {...props} />;
}

/* -------------------------------- Forms ------------------------------- */

const fieldBase =
  'w-full rounded-xl border border-line bg-[#0b1019] px-3 text-sm text-text placeholder:text-faint transition-colors focus:border-accent/70 focus:outline-none focus:ring-2 focus:ring-accent/20 disabled:opacity-50';

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <input ref={ref} className={cn(fieldBase, 'h-10', className)} {...props} />
));
Input.displayName = 'Input';

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...props }, ref) => (
  <textarea ref={ref} className={cn(fieldBase, 'min-h-[88px] py-2 leading-relaxed', className)} {...props} />
));
Textarea.displayName = 'Textarea';

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(({ className, children, ...props }, ref) => (
  <select ref={ref} className={cn(fieldBase, 'h-10 appearance-none bg-[url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%2712%27 height=%2712%27 viewBox=%270 0 24 24%27 fill=%27none%27 stroke=%27%238B9AB0%27 stroke-width=%272%27%3E%3Cpath d=%27m6 9 6 6 6-6%27/%3E%3C/svg%3E")] bg-[length:14px] bg-[right_10px_center] bg-no-repeat pr-8', className)} {...props}>
    {children}
  </select>
));
Select.displayName = 'Select';

export function Label({ className, ...props }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn('text-[13px] font-medium text-muted', className)} {...props} />;
}

export function Field({ label, hint, error, children, className }: { label: React.ReactNode; hint?: React.ReactNode; error?: string | null; children: React.ReactNode; className?: string }) {
  const id = React.useId();
  const child = React.isValidElement(children) ? React.cloneElement(children as React.ReactElement<{ id?: string }>, { id: (children.props as { id?: string }).id ?? id }) : children;
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <Label htmlFor={id}>{label}</Label>
      {child}
      {hint && !error && <p className="text-xs text-faint">{hint}</p>}
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  );
}

export function Switch({ checked, onCheckedChange, label, id, disabled }: { checked: boolean; onCheckedChange: (v: boolean) => void; label?: React.ReactNode; id?: string; disabled?: boolean }) {
  const auto = React.useId();
  const sid = id ?? auto;
  return (
    <div className="flex items-center gap-3">
      <SwitchPrimitive.Root
        id={sid}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
        className="relative h-6 w-11 shrink-0 rounded-full border border-line bg-surface-2 transition-colors data-[state=checked]:border-accent/60 data-[state=checked]:bg-accent/80 disabled:opacity-50"
      >
        <SwitchPrimitive.Thumb className="block size-5 translate-x-0.5 rounded-full bg-text shadow transition-transform data-[state=checked]:translate-x-[21px]" />
      </SwitchPrimitive.Root>
      {label && (
        <label htmlFor={sid} className="text-sm text-text">
          {label}
        </label>
      )}
    </div>
  );
}

export function Segmented<T extends string>({ value, onChange, options, className, size = 'md' }: { value: T; onChange: (v: T) => void; options: { value: T; label: React.ReactNode }[]; className?: string; size?: 'sm' | 'md' }) {
  return (
    <div role="radiogroup" className={cn('inline-flex rounded-xl border border-line bg-[#0b1019] p-1', className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            'rounded-lg px-3 font-medium transition-colors',
            size === 'sm' ? 'h-7 text-xs' : 'h-8 text-[13px]',
            value === o.value ? 'bg-surface-2 text-text shadow-[0_0_0_1px_var(--color-line-2)]' : 'text-muted hover:text-text',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ------------------------------- Badges ------------------------------- */

const badgeVariants = cva('inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap', {
  variants: {
    tone: {
      neutral: 'bg-surface-2 text-muted border border-line',
      accent: 'bg-accent-soft text-accent border border-accent/25',
      success: 'bg-success/10 text-success border border-success/25',
      warning: 'bg-warning/10 text-warning border border-warning/25',
      danger: 'bg-danger/10 text-danger border border-danger/25',
      violet: 'bg-violet/10 text-violet border border-violet/25',
    },
  },
  defaultVariants: { tone: 'neutral' },
});

export function Badge({ className, tone, ...props }: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}

/* ------------------------------ Progress ------------------------------ */

export function Progress({ value, className, tone = 'accent' }: { value: number | null; className?: string; tone?: 'accent' | 'success' | 'warning' }) {
  const v = value == null ? 0 : Math.max(0, Math.min(100, value));
  const color = tone === 'success' ? 'bg-success' : tone === 'warning' ? 'bg-warning' : 'bg-accent';
  return (
    <div className={cn('h-1.5 w-full overflow-hidden rounded-full bg-[#1a2436]', className)} role="progressbar" aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100}>
      <div className={cn('h-full rounded-full transition-[width] duration-500', color, value == null && 'opacity-0')} style={{ width: `${v}%`, boxShadow: `0 0 12px var(--color-${tone === 'accent' ? 'accent' : tone})` }} />
    </div>
  );
}

export function Ring({ value, size = 56, stroke = 5, label }: { value: number | null; size?: number; stroke?: number; label?: React.ReactNode }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = value == null ? 0 : Math.max(0, Math.min(100, value));
  return (
    <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} stroke="#1a2436" strokeWidth={stroke} fill="none" />
        <circle cx={size / 2} cy={size / 2} r={r} stroke="var(--color-accent)" strokeWidth={stroke} fill="none" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c - (v / 100) * c} style={{ transition: 'stroke-dashoffset 600ms ease', filter: 'drop-shadow(0 0 4px var(--color-accent))' }} />
      </svg>
      <span className="absolute font-display text-[13px] font-semibold">{label ?? (value == null ? '—' : `${Math.round(v)}%`)}</span>
    </div>
  );
}

/* ---------------------------- Empty states ---------------------------- */

export function EmptyState({ icon: Icon, title, children, action, className, compact }: { icon?: LucideIcon; title: React.ReactNode; children?: React.ReactNode; action?: React.ReactNode; className?: string; compact?: boolean }) {
  return (
    <div className={cn('flex flex-col items-center justify-center text-center', compact ? 'gap-2 py-6' : 'gap-3 py-12', className)}>
      {Icon && (
        <div className="relative">
          <div className="absolute inset-0 rounded-2xl bg-accent/20 blur-xl" />
          <div className="relative flex size-11 items-center justify-center rounded-2xl border border-line bg-surface-2">
            <Icon className="size-5 text-accent" />
          </div>
        </div>
      )}
      <div className="font-display text-[15px] font-semibold text-text">{title}</div>
      {children && <div className="max-w-sm text-sm text-muted">{children}</div>}
      {action && <div className="mt-1">{action}</div>}
    </div>
  );
}

/* --------------------------- Page structure --------------------------- */

export function PageHeader({ title, subtitle, actions, icon: Icon, eyebrow }: { title: React.ReactNode; subtitle?: React.ReactNode; actions?: React.ReactNode; icon?: LucideIcon; eyebrow?: React.ReactNode }) {
  return (
    <div className="mb-5 flex flex-col gap-3 sm:mb-6 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow && <div className="mb-1 text-xs font-semibold uppercase tracking-[0.14em] text-accent">{eyebrow}</div>}
        <h1 className="flex items-center gap-2.5 font-display text-2xl font-semibold tracking-tight sm:text-[28px]">
          {Icon && <Icon className="size-6 text-accent" />}
          {title}
        </h1>
        {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Stat({ label, value, hint, tone }: { label: React.ReactNode; value: React.ReactNode; hint?: React.ReactNode; tone?: 'warning' | 'success' }) {
  return (
    <div className="min-w-0 rounded-xl border border-line bg-[#0c121c] px-3.5 py-3">
      <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-faint">{label}</div>
      <div className={cn('mt-1 font-display text-xl font-semibold', tone === 'warning' && 'text-warning', tone === 'success' && 'text-success')}>{value}</div>
      {hint && <div className="mt-0.5 break-words text-xs text-muted">{hint}</div>}
    </div>
  );
}

/* ------------------------------- Dialogs ------------------------------ */

export function Dialog({ open, onOpenChange, title, description, children, footer, wide, side }: { open: boolean; onOpenChange: (o: boolean) => void; title: React.ReactNode; description?: React.ReactNode; children: React.ReactNode; footer?: React.ReactNode; wide?: boolean; side?: boolean }) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-[#03060c]/75 backdrop-blur-sm data-[state=open]:animate-fade-in" />
        <DialogPrimitive.Content
          className={cn(
            'fixed z-50 flex max-h-[92dvh] flex-col border border-line bg-[#0e141f] shadow-2xl outline-none data-[state=open]:animate-rise',
            side
              ? 'inset-y-0 right-0 w-full max-w-xl rounded-none sm:rounded-l-2xl'
              : 'inset-x-0 bottom-0 rounded-t-2xl sm:inset-auto sm:left-1/2 sm:top-1/2 sm:w-[calc(100vw-2rem)] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl',
            !side && (wide ? 'sm:max-w-3xl' : 'sm:max-w-lg'),
          )}
        >
          <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
            <div className="min-w-0">
              <DialogPrimitive.Title className="font-display text-lg font-semibold">{title}</DialogPrimitive.Title>
              {description ? <DialogPrimitive.Description className="mt-0.5 text-sm text-muted">{description}</DialogPrimitive.Description> : <DialogPrimitive.Description className="sr-only">{typeof title === 'string' ? title : 'Dialog'}</DialogPrimitive.Description>}
            </div>
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" size="iconSm" aria-label="Close">
                <X />
              </Button>
            </DialogPrimitive.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{footer}</div>}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/* -------------------------------- Tabs -------------------------------- */

export const Tabs = TabsPrimitive.Root;

export function TabsList({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.List>) {
  return <TabsPrimitive.List className={cn('inline-flex max-w-full overflow-x-auto rounded-xl border border-line bg-[#0b1019] p-1', className)} {...props} />;
}

export function TabsTrigger({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      className={cn(
        'inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[13px] font-medium whitespace-nowrap text-muted transition-colors hover:text-text data-[state=active]:bg-surface-2 data-[state=active]:text-text data-[state=active]:shadow-[0_0_0_1px_var(--color-line-2)] [&_svg]:size-3.5',
        className,
      )}
      {...props}
    />
  );
}

export function TabsContent({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return <TabsPrimitive.Content className={cn('mt-4 outline-none data-[state=active]:animate-fade-in', className)} {...props} />;
}

/* ------------------------------- Misc --------------------------------- */

export function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="rounded-md border border-line bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-muted">{children}</kbd>;
}

export function Divider({ className }: { className?: string }) {
  return <div className={cn('h-px w-full bg-line', className)} />;
}

export function SectionTitle({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="mb-2 flex items-center justify-between">
      <h3 className="text-[12px] font-semibold uppercase tracking-[0.1em] text-faint">{children}</h3>
      {action}
    </div>
  );
}

export function IconBadge({ icon: Icon, className }: { icon: LucideIcon; className?: string }) {
  return (
    <div className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface-2', className)}>
      <Icon className="size-4 text-accent" />
    </div>
  );
}

export function Chip({ active, onClick, children, className }: { active?: boolean; onClick?: () => void; children: React.ReactNode; className?: string }) {
  return (
    <button type="button" onClick={onClick} className={cn('inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-xs font-medium transition-colors', active ? 'border-accent/50 bg-accent-soft text-accent' : 'border-line text-muted hover:border-line-2 hover:text-text', className)}>
      {children}
    </button>
  );
}
