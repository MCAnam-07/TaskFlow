import { AlertTriangle, CheckCircle2, Info, Loader2, X, XCircle } from 'lucide-react';
import * as React from 'react';
import { cn } from '@/presentation/lib/utils';
import { useAppStore } from '@/presentation/store/app-store';
import { Button, Modal } from './primitives';

export const PageHeader: React.FC<{
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}> = ({ title, subtitle, actions }) => (
  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6">
    <div>
      <h1 className="text-2xl font-bold tracking-tight text-foreground">{title}</h1>
      {subtitle && <p className="text-sm text-muted-foreground mt-0.5">{subtitle}</p>}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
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
    navy: 'bg-[#16324F]/10 text-[#16324F] dark:bg-[#1f446b]/40 dark:text-slate-100',
    teal: 'bg-[#DFF5EF] text-[#20A88A] dark:bg-[#123d35] dark:text-[#6ee7cb]',
    amber: 'bg-[#FEF3C7] text-[#b47c11] dark:bg-[#453009] dark:text-[#F4B942]',
    danger: 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300',
  }[tone];

  return (
    <div className="rounded-xl border border-border bg-card p-4 shadow-xs flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <p className="text-xl font-bold tracking-tight text-foreground mt-1 truncate">{value}</p>
        {sublabel && <p className="text-xs text-muted-foreground mt-1 truncate">{sublabel}</p>}
      </div>
      {icon && (
        <div className={cn('h-10 w-10 rounded-xl flex items-center justify-center shrink-0', iconBg)}>
          {icon}
        </div>
      )}
    </div>
  );
};

export const LoadingState: React.FC<{ message?: string }> = ({ message = 'Memuat data lokal...' }) => (
  <div className="flex flex-col items-center justify-center py-14 text-muted-foreground gap-3">
    <Loader2 className="h-7 w-7 animate-spin text-[#20A88A]" />
    <p className="text-sm font-medium">{message}</p>
  </div>
);

export const EmptyState: React.FC<{
  icon?: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({ icon, title, description, action }) => (
  <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-card/60 py-12 px-6 text-center">
    {icon && (
      <div className="h-12 w-12 rounded-2xl bg-[#DFF5EF] dark:bg-[#16324F] text-[#16324F] dark:text-[#20A88A] flex items-center justify-center mb-3">
        {icon}
      </div>
    )}
    <h3 className="text-base font-bold text-foreground">{title}</h3>
    <p className="text-sm text-muted-foreground max-w-md mt-1">{description}</p>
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
      <p className="text-sm text-red-800 dark:text-red-200">{message}</p>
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
    <div className="flex items-center justify-between gap-3 pt-4 border-t border-border mt-4 text-xs text-muted-foreground">
      <span>
        Menampilkan {from}–{to} dari {totalItems} data
      </span>
      <div className="flex items-center gap-1.5">
        <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
          Sebelumnya
        </Button>
        <span className="px-2 font-semibold text-foreground">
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
      className="fixed bottom-20 md:bottom-5 right-4 z-[60] flex flex-col gap-2 w-[calc(100%-2rem)] max-w-sm"
    >
      {toasts.map((t) => {
        const icon =
          t.type === 'success' ? (
            <CheckCircle2 className="h-4 w-4 text-[#20A88A] shrink-0" />
          ) : t.type === 'error' ? (
            <XCircle className="h-4 w-4 text-red-600 shrink-0" />
          ) : t.type === 'warning' ? (
            <AlertTriangle className="h-4 w-4 text-[#d99714] shrink-0" />
          ) : (
            <Info className="h-4 w-4 text-[#16324F] dark:text-[#20A88A] shrink-0" />
          );

        return (
          <div
            key={t.id}
            className="rounded-xl border border-border bg-card shadow-lg p-3.5 flex items-start gap-2.5"
          >
            <div className="mt-0.5">{icon}</div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-foreground">{t.title}</p>
              {t.description && (
                <p className="text-xs text-muted-foreground mt-0.5 break-words">{t.description}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              aria-label="Tutup notifikasi"
              className="text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
