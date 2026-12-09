import * as React from 'react';
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Select } from './base';
import { FormDialog } from './dialogs';
import { ErrorState, SkeletonLoader } from './states';
import { cn } from './utils';

export interface KpiCardProps {
  id: string;
  label: string;
  value: number | string;
  unit?: 'count' | 'percent';
  locale?: 'lo' | 'en';
  icon?: React.ReactNode;
  active?: boolean;
  drillDownHint?: string;
  onDrillDown?: () => void;
  compact?: boolean;
}

export function KpiCard({
  label,
  value,
  unit = 'count',
  locale = 'lo',
  icon,
  active = false,
  drillDownHint,
  onDrillDown,
  compact = false,
}: KpiCardProps) {
  const formattedValue =
    typeof value === 'number'
      ? `${new Intl.NumberFormat(locale === 'lo' ? 'lo-LA' : 'en-US').format(value)}${unit === 'percent' ? '%' : ''}`
      : value;

  const content = (
    <div className={cn('flex items-start justify-between gap-3', compact ? 'p-3.5' : 'p-5')}>
      <div className="min-w-0">
        <p className="truncate text-xs text-slate-500 dark:text-slate-400">{label}</p>
        <p
          className={cn(
            'mt-1.5 font-bold text-[#0057B8] dark:text-[#0EA5E9]',
            compact ? 'text-xl' : 'text-2xl',
          )}
        >
          {formattedValue}
        </p>
        {drillDownHint ? (
          <p className="mt-1 truncate text-[11px] text-slate-400 dark:text-slate-500">
            {drillDownHint}
          </p>
        ) : null}
      </div>
      {icon ? (
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-50 dark:bg-sky-950/60 text-[#0057B8] dark:text-[#0EA5E9]">
          {icon}
        </div>
      ) : null}
    </div>
  );

  if (onDrillDown) {
    return (
      <button
        type="button"
        onClick={onDrillDown}
        aria-pressed={active}
        className={cn(
          'w-full rounded-2xl border bg-white dark:bg-slate-900 text-left shadow-sm transition-all hover:border-[#0EA5E9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0EA5E9] cursor-pointer',
          active
            ? 'border-[#0057B8] ring-2 ring-[#0EA5E9]'
            : 'border-slate-200/80 dark:border-slate-800',
        )}
      >
        {content}
      </button>
    );
  }

  return <Card>{content}</Card>;
}

export interface DepartmentOption {
  id: string;
  code: string;
  nameLo: string;
  nameEn: string;
}

export function DepartmentFilter({
  value,
  onChange,
  departments,
  locale,
  allLabel,
  ariaLabel,
  className,
}: {
  value: string;
  onChange: (nextId: string) => void;
  departments: DepartmentOption[];
  locale: 'lo' | 'en';
  allLabel: string;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <Select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-label={ariaLabel ?? allLabel}
      className={className}
    >
      <option value="">{allLabel}</option>
      {departments.map((d) => (
        <option key={d.id} value={d.id}>
          {d.code} · {locale === 'lo' ? d.nameLo : d.nameEn}
        </option>
      ))}
    </Select>
  );
}

export function DateRangeFilter({
  from,
  to,
  onChange,
  fromLabel,
  toLabel,
  presets,
}: {
  from: string;
  to: string;
  onChange: (next: { from: string; to: string }) => void;
  fromLabel: string;
  toLabel: string;
  presets?: Array<{ label: string; from: string; to: string }>;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex items-center gap-1.5">
        <Input
          type="date"
          value={from}
          onChange={(e) => onChange({ from: e.target.value, to })}
          aria-label={fromLabel}
          title={fromLabel}
          className="w-36 sm:w-40"
        />
        <span className="text-xs text-slate-400">–</span>
        <Input
          type="date"
          value={to}
          onChange={(e) => onChange({ from, to: e.target.value })}
          aria-label={toLabel}
          title={toLabel}
          className="w-36 sm:w-40"
        />
      </div>
      {presets && presets.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1">
          {presets.map((preset) => {
            const isSelected = from === preset.from && to === preset.to;
            return (
              <Button
                key={preset.label}
                variant={isSelected ? 'secondary' : 'outline'}
                size="sm"
                onClick={() => onChange({ from: preset.from, to: preset.to })}
                className="h-8 px-2.5 text-[11px]"
              >
                {preset.label}
              </Button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export function ExportMenu({
  onExport,
  disabled = false,
  exporting = false,
  labels,
}: {
  onExport: (format: 'xlsx' | 'pdf') => void | Promise<void>;
  disabled?: boolean;
  exporting?: boolean;
  labels: {
    button: string;
    exporting: string;
    excel: string;
    excelDesc: string;
    pdf: string;
    pdfDesc: string;
  };
}) {
  const [open, setOpen] = React.useState(false);
  const containerRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative inline-block">
      <Button
        variant="outline"
        size="sm"
        disabled={disabled || exporting}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          className="h-4 w-4 text-[#0057B8]"
        >
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="7 10 12 15 17 10" />
          <line x1="12" y1="15" x2="12" y2="3" />
        </svg>
        <span>{exporting ? labels.exporting : labels.button}</span>
      </Button>

      {open ? (
        <div
          role="menu"
          className="absolute right-0 z-40 mt-2 w-60 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1.5 shadow-lg"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              void onExport('xlsx');
            }}
            className="w-full rounded-lg px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              {labels.excel}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">{labels.excelDesc}</p>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              void onExport('pdf');
            }}
            className="w-full rounded-lg px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">{labels.pdf}</p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">{labels.pdfDesc}</p>
          </button>
        </div>
      ) : null}
    </div>
  );
}

export interface DashboardWidgetConfig {
  id: string;
  label: string;
}

export interface DashboardLayoutProps {
  title: string;
  subtitle: string;
  lastUpdatedFormatted?: string | null;
  lastUpdatedLabel: string;
  refreshLabel: string;
  isFetching?: boolean;
  isLoading?: boolean;
  error?: string | null;
  errorTitle?: string;
  retryLabel?: string;
  onRefresh?: () => void;
  actions?: React.ReactNode;
  filters?: React.ReactNode;
  activeCrossFilter?: { label: string; clearLabel: string; onClear: () => void } | null;
  kpis?: React.ReactNode;
  charts?: React.ReactNode;
  children?: React.ReactNode;
  // Optional widget customization support
  widgetCustomization?: {
    widgets: DashboardWidgetConfig[];
    hiddenWidgetIds: string[];
    compactDensity: boolean;
    onSave: (next: { hiddenWidgetIds: string[]; compactDensity: boolean }) => void | Promise<void>;
    labels: {
      button: string;
      title: string;
      compactMode: string;
      resetDefault: string;
      save: string;
      cancel: string;
    };
  };
}

export function DashboardLayout({
  title,
  subtitle,
  lastUpdatedFormatted,
  lastUpdatedLabel,
  refreshLabel,
  isFetching = false,
  isLoading = false,
  error = null,
  errorTitle = 'Error',
  retryLabel = 'Retry',
  onRefresh,
  actions,
  filters,
  activeCrossFilter,
  kpis,
  charts,
  children,
  widgetCustomization,
}: DashboardLayoutProps) {
  const [customizeOpen, setCustomizeOpen] = React.useState(false);
  const [draftHidden, setDraftHidden] = React.useState<string[]>([]);
  const [draftCompact, setDraftCompact] = React.useState(false);

  React.useEffect(() => {
    if (customizeOpen && widgetCustomization) {
      setDraftHidden(widgetCustomization.hiddenWidgetIds);
      setDraftCompact(widgetCustomization.compactDensity);
    }
  }, [customizeOpen, widgetCustomization]);

  const toggleWidgetVisibility = (id: string) => {
    setDraftHidden((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  return (
    <div className="space-y-5">
      {/* Header Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="truncate text-xl font-bold text-slate-900 dark:text-slate-100">{title}</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {lastUpdatedFormatted ? (
            <span className="rounded-lg bg-slate-200/70 dark:bg-slate-800 px-2.5 py-1 text-xs text-slate-600 dark:text-slate-300">
              {lastUpdatedLabel}: {lastUpdatedFormatted}
            </span>
          ) : null}

          {widgetCustomization ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCustomizeOpen(true)}
              data-testid="customize-widgets-btn"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                className="h-4 w-4 text-[#0057B8]"
              >
                <rect x="3" y="3" width="7" height="7" rx="1" />
                <rect x="14" y="3" width="7" height="7" rx="1" />
                <rect x="14" y="14" width="7" height="7" rx="1" />
                <rect x="3" y="14" width="7" height="7" rx="1" />
              </svg>
              <span>{widgetCustomization.labels.button}</span>
            </Button>
          ) : null}

          {onRefresh ? (
            <Button variant="outline" size="sm" onClick={onRefresh} disabled={isFetching}>
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                className={cn('h-4 w-4', isFetching && 'animate-spin')}
              >
                <polyline points="23 4 23 10 17 10" />
                <polyline points="1 20 1 14 7 14" />
                <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
              </svg>
              <span>{refreshLabel}</span>
            </Button>
          ) : null}

          {actions}
        </div>
      </div>

      {/* Filters Card */}
      {filters ? (
        <Card>
          <CardContent className="pt-5">{filters}</CardContent>
        </Card>
      ) : null}

      {/* Active Cross-Filter Pill */}
      {activeCrossFilter ? (
        <div className="flex items-center justify-between rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/50 px-4 py-2 text-xs">
          <span className="font-medium text-[#0057B8] dark:text-sky-300">
            {activeCrossFilter.label}
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={activeCrossFilter.onClear}
            className="h-7 px-2 text-xs"
          >
            {activeCrossFilter.clearLabel}
          </Button>
        </div>
      ) : null}

      {/* Error State */}
      {error ? (
        <ErrorState
          title={errorTitle}
          description={error}
          retryLabel={retryLabel}
          onRetry={onRefresh}
        />
      ) : null}

      {/* Loading Skeleton or Actual Sections */}
      {isLoading ? (
        <div className="space-y-5">
          <SkeletonLoader variant="kpi" rows={4} />
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <SkeletonLoader variant="chart" />
            <SkeletonLoader variant="chart" />
          </div>
          <SkeletonLoader variant="table" rows={5} />
        </div>
      ) : (
        <>
          {kpis}
          {charts}
          {children}
        </>
      )}

      {/* Widget Customization Modal */}
      {widgetCustomization ? (
        <FormDialog
          open={customizeOpen}
          onClose={() => setCustomizeOpen(false)}
          title={widgetCustomization.labels.title}
          closeLabel={widgetCustomization.labels.cancel}
          footer={
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setDraftHidden([]);
                  setDraftCompact(false);
                }}
              >
                {widgetCustomization.labels.resetDefault}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setCustomizeOpen(false)}>
                {widgetCustomization.labels.cancel}
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={async () => {
                  await widgetCustomization.onSave({
                    hiddenWidgetIds: draftHidden,
                    compactDensity: draftCompact,
                  });
                  setCustomizeOpen(false);
                }}
              >
                {widgetCustomization.labels.save}
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <label className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2.5 text-sm cursor-pointer">
              <span className="font-medium">{widgetCustomization.labels.compactMode}</span>
              <input
                type="checkbox"
                checked={draftCompact}
                onChange={(e) => setDraftCompact(e.target.checked)}
                className="h-4 w-4 accent-[#0057B8]"
              />
            </label>

            <div className="space-y-2">
              {widgetCustomization.widgets.map((w) => {
                const visible = !draftHidden.includes(w.id);
                return (
                  <label
                    key={w.id}
                    className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2.5 text-sm cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <span>{w.label}</span>
                    <input
                      type="checkbox"
                      checked={visible}
                      onChange={() => toggleWidgetVisibility(w.id)}
                      className="h-4 w-4 accent-[#0057B8]"
                    />
                  </label>
                );
              })}
            </div>
          </div>
        </FormDialog>
      ) : null}
    </div>
  );
}

export { CardHeader, CardTitle };
