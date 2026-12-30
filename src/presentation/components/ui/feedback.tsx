import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import * as React from 'react';
import { cn } from '@/presentation/lib/utils';
import { useAppStore } from '@/presentation/store/app-store';
import { Button, Modal } from './primitives';

export const PageHeader: React.FC<{
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}> = ({ title, subtitle, actions }) => (
  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3.5 mb-5">
    <div className="min-w-0">
      <h1 className="text-xl sm:text-2xl font-bold tracking-[-0.02em] text-foreground leading-tight">
        {title}
      </h1>
      {subtitle && (
        <p className="text-xs sm:text-sm text-muted-foreground mt-1 max-w-2xl leading-relaxed">
          {subtitle}
        </p>
      )}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
  </div>
);

export const StatCard: React.FC<{
  label: string;
  value: string | number;
  sublabel?: string;
  icon?: React.ReactNode;
  tone?: 'navy' | 'teal' | 'amber' | 'danger';
}> = ({ label, value, sublabel, icon, tone = 'navy' }) => {
  const iconBg = {
    navy: 'bg-[#16324F]/10 text-[#16324F] dark:bg-[#1F446B]/45 dark:text-slate-100',
    teal: 'bg-[#DFF5EF] text-[#137C66] dark:bg-[#123D35] dark:text-[#6EE7CB]',
    amber: 'bg-[#FEF3C7] text-[#A16207] dark:bg-[#453009] dark:text-[#F4B942]',
    danger: 'bg-red-50 text-red-700 dark:bg-red-950/80 dark:text-red-300',
  }[tone];

  return (
    <div className="rounded-xl border border-border bg-card p-3.5 sm:p-4 shadow-[var(--shadow-card)] transition-colors hover:border-foreground/15 flex items-start justify-between gap-2.5 sm:gap-3">
      <div className="min-w-0">
        <p className="text-xs font-medium text-muted-foreground leading-snug">{label}</p>
        <p className="text-xl sm:text-2xl font-bold tracking-[-0.02em] tabular-nums text-foreground mt-1.5 leading-none truncate">
          {value}
        </p>
        {sublabel && (
          <p className="text-[11px] text-muted-foreground mt-2 leading-snug line-clamp-1">{sublabel}</p>
        )}
      </div>
      {icon && (
        <div
          className={cn(
            'h-8 w-8 sm:h-9 sm:w-9 rounded-lg flex items-center justify-center shrink-0',
            iconBg,
          )}
        >
          {icon}
        </div>
      )}
    </div>
  );
};

export const LoadingState: React.FC<{ message?: string }> = ({
  message = 'Memuat data lokal...',
}) => (
  <div role="status" aria-live="polite" className="space-y-4 py-2">
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
      {[0, 1, 2, 3].map((idx) => (
        <div
          key={idx}
          className="rounded-xl border border-border bg-card p-4 space-y-2.5 animate-pulse"
        >
          <div className="h-3 w-24 rounded bg-muted" />
          <div className="h-6 w-16 rounded bg-muted" />
          <div className="h-2.5 w-28 rounded bg-muted/70" />
        </div>
      ))}
    </div>
    <div className="rounded-xl border border-border bg-card p-5 space-y-3 animate-pulse">
      <div className="h-4 w-44 rounded bg-muted" />
      <div className="h-3 w-full rounded bg-muted/70" />
      <div className="h-3 w-5/6 rounded bg-muted/70" />
      <div className="h-3 w-2/3 rounded bg-muted/60" />
    </div>
    <p className="text-xs font-medium text-muted-foreground text-center">{message}</p>
  </div>
);

export const EmptyState: React.FC<{
  icon?: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
  variant?: 'card' | 'inline';
}> = ({ icon, title, description, action, variant = 'card' }) => (
  <div
    className={cn(
      'flex flex-col items-center justify-center py-10 px-6 text-center',
      variant === 'card'
        ? 'rounded-xl border border-border bg-card/80 shadow-[var(--shadow-card)]'
        : 'rounded-lg bg-muted/30',
    )}
  >
    {icon && (
      <div className="h-11 w-11 rounded-xl bg-[#DFF5EF] dark:bg-[#16324F] text-[#137C66] dark:text-[#6EE7CB] flex items-center justify-center mb-3">
        {icon}
      </div>
    )}
    <h3 className="text-sm sm:text-base font-bold text-foreground">{title}</h3>
    <p className="text-xs sm:text-sm text-muted-foreground max-w-md mt-1 leading-relaxed">
      {description}
    </p>
    {action && <div className="mt-4">{action}</div>}
  </div>
);

export const ErrorBanner: React.FC<{ message: string; onRetry?: () => void }> = ({
  message,
  onRetry,
}) => (
  <div
    role="alert"
    className="rounded-xl border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/50 p-4 flex items-start justify-between gap-3 mb-4"
  >
    <div className="flex items-start gap-2.5">
      <XCircle className="h-5 w-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
      <p className="text-sm text-red-800 dark:text-red-200 leading-relaxed">{message}</p>
    </div>
    {onRetry && (
      <Button size="sm" variant="outline" onClick={onRetry}>
        Coba Lagi
      </Button>
    )}
  </div>
);

export const ConfirmDialog: React.FC<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel?: string;
  destructive?: boolean;
  loading?: boolean;
  onConfirm: () => Promise<void> | void;
}> = ({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = 'Ya, Lanjutkan',
  destructive = true,
  loading = false,
  onConfirm,
}) => (
  <Modal open={open} onOpenChange={onOpenChange} title={title} description={description} maxWidthClass="max-w-md">
    <div className="flex justify-end gap-2 mt-4">
      <Button variant="outline" onClick={() => onOpenChange(false)} disabled={loading}>
        Batal
      </Button>
      <Button
        variant={destructive ? 'destructive' : 'primary'}
        disabled={loading}
        onClick={async () => {
          await onConfirm();
          onOpenChange(false);
        }}
      >
        {loading ? 'Memproses...' : confirmLabel}
      </Button>
    </div>
  </Modal>
);

export const PaginationBar: React.FC<{
  page: number;
  pageSize: number;
  totalItems: number;
  onPageChange: (page: number) => void;
}> = ({ page, pageSize, totalItems, onPageChange }) => {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  if (totalPages <= 1) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(totalItems, page * pageSize);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-border mt-4 text-xs text-muted-foreground">
      <span className="tabular-nums">
        Menampilkan {from}–{to} dari {totalItems} data
      </span>
      <div className="flex items-center gap-1.5">
        <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
          Sebelumnya
        </Button>
        <span className="px-2 font-semibold text-foreground tabular-nums">
          {page} / {totalPages}
        </span>
        <Button
          size="sm"
          variant="outline"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          Berikutnya
        </Button>
      </div>
    </div>
  );
};

export const ToastViewport: React.FC = () => {
  const toasts = useAppStore((s) => s.toasts);
  const dismissToast = useAppStore((s) => s.dismissToast);
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed bottom-20 lg:bottom-5 right-4 z-[60] flex flex-col gap-2 w-[calc(100%-2rem)] max-w-sm"
    >
      {toasts.map((t) => {
        const toneBorder =
          t.type === 'success'
            ? 'border-[#20A88A]/40'
            : t.type === 'error'
              ? 'border-destructive/40'
              : t.type === 'warning'
                ? 'border-[#F4B942]/50'
                : 'border-border';

        const icon =
          t.type === 'success' ? (
            <CheckCircle2 className="h-4 w-4 text-[#137C66] dark:text-[#20A88A] shrink-0" />
          ) : t.type === 'error' ? (
            <XCircle className="h-4 w-4 text-destructive shrink-0" />
          ) : t.type === 'warning' ? (
            <AlertTriangle className="h-4 w-4 text-[#C68A12] dark:text-[#F4B942] shrink-0" />
          ) : (
            <Info className="h-4 w-4 text-[#16324F] dark:text-[#6EE7CB] shrink-0" />
          );

        return (
          <div
            key={t.id}
            className={cn(
              'tf-animate-toast rounded-xl border bg-card shadow-[var(--shadow-elevated)] p-3.5 flex items-start gap-2.5',
              toneBorder,
            )}
          >
            <div className="mt-0.5">{icon}</div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-foreground leading-snug">{t.title}</p>
              {t.description && (
                <p className="text-xs text-muted-foreground mt-0.5 break-words leading-relaxed">
                  {t.description}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              aria-label="Tutup notifikasi"
              className="h-6 w-6 -mr-1 -mt-0.5 shrink-0 inline-flex items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground transition-colors cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
