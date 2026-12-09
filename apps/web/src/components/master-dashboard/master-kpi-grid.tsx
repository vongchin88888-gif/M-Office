'use client';

import * as React from 'react';
import type { Dictionary } from '@moffice/config';
import type { Locale, MasterKpiCardDto } from '@moffice/types';
import { Badge, Button, cn } from '@moffice/ui';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Building2,
  CalendarCheck,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Cpu,
  FileText,
  Filter,
  FolderKanban,
  Lock,
  Minus,
  Package,
  Truck,
  UserCheck,
  Users,
} from 'lucide-react';

function renderKpiIcon(key: MasterKpiCardDto['key']) {
  switch (key) {
    case 'total-employees':
      return <Users className="h-4 w-4" />;
    case 'active-departments':
      return <Building2 className="h-4 w-4" />;
    case 'scheduled-employees':
      return <CalendarClock className="h-4 w-4" />;
    case 'checked-in-employees':
      return <UserCheck className="h-4 w-4" />;
    case 'on-time-employees':
      return <CheckCircle2 className="h-4 w-4" />;
    case 'late-employees':
      return <Clock className="h-4 w-4" />;
    case 'approved-leave':
      return <CalendarCheck className="h-4 w-4" />;
    case 'evaluated-absences':
      return <AlertTriangle className="h-4 w-4" />;
    case 'pending-approvals':
      return <ClipboardCheck className="h-4 w-4" />;
    case 'incoming-outgoing-docs':
      return <FileText className="h-4 w-4" />;
    case 'open-completed-tasks':
      return <FolderKanban className="h-4 w-4" />;
    case 'overdue-tasks':
      return <Activity className="h-4 w-4" />;
    case 'total-assigned-assets':
      return <Package className="h-4 w-4" />;
    case 'available-vehicles':
      return <Truck className="h-4 w-4" />;
    case 'upcoming-meetings':
      return <CalendarClock className="h-4 w-4" />;
    case 'device-health':
      return <Cpu className="h-4 w-4" />;
  }
}

export function MasterKpiGrid({
  kpis,
  locale,
  t,
  compact,
  activeCrossFilterKey,
  activeCrossFilterValue,
  onCrossFilter,
  onDrillDown,
}: {
  kpis: MasterKpiCardDto[];
  locale: Locale;
  t: Dictionary;
  compact: boolean;
  activeCrossFilterKey?: string;
  activeCrossFilterValue?: string;
  onCrossFilter: (key: string, value: string) => void;
  onDrillDown: (route: string) => void;
}) {
  const nf = React.useMemo(
    () => new Intl.NumberFormat(locale === 'lo' ? 'lo-LA' : 'en-US'),
    [locale],
  );

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {kpis.map((kpi) => {
        const label =
          t.masterDashboard.kpis[kpi.labelKey as keyof typeof t.masterDashboard.kpis] ??
          kpi.labelKey;
        const secondaryLabel = kpi.secondaryLabelKey
          ? t.masterDashboard.secondaryLabels[
              kpi.secondaryLabelKey as keyof typeof t.masterDashboard.secondaryLabels
            ]
          : undefined;
        const isFiltered =
          Boolean(kpi.crossFilterKey && kpi.crossFilterValue) &&
          activeCrossFilterKey === kpi.crossFilterKey &&
          activeCrossFilterValue === kpi.crossFilterValue;

        const isUnavailable = kpi.statusCode === 'AWAITING_DOMAIN_PHASE';
        const isRestricted = kpi.statusCode === 'PERMISSION_RESTRICTED';

        return (
          <div
            key={kpi.key}
            className={cn(
              'flex flex-col justify-between rounded-2xl border bg-white dark:bg-slate-900 shadow-sm transition-all',
              compact ? 'p-3.5' : 'p-4',
              isFiltered
                ? 'border-[#0057B8] ring-2 ring-[#0EA5E9]'
                : isUnavailable
                  ? 'border-amber-200/80 dark:border-amber-900/50'
                  : 'border-slate-200/80 dark:border-slate-800',
            )}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <Badge tone="neutral" className="text-[10px]">
                    {kpi.moduleCode}
                  </Badge>
                  {isUnavailable ? (
                    <Badge tone="warning" className="text-[10px]">
                      {kpi.pendingOpenQuestions?.join(', ') ||
                        t.masterDashboard.availability.unavailableBadge}
                    </Badge>
                  ) : isRestricted ? (
                    <Badge tone="neutral" className="text-[10px]">
                      <Lock className="mr-0.5 h-2.5 w-2.5" />
                      {t.masterDashboard.availability.restrictedBadge}
                    </Badge>
                  ) : null}
                </div>
                <p className="mt-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                  {label}
                </p>
              </div>
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-[#0057B8] dark:bg-sky-950/60 dark:text-[#0EA5E9]">
                {renderKpiIcon(kpi.key)}
              </div>
            </div>

            <div className="mt-2 flex items-baseline justify-between gap-2">
              <div className="flex items-baseline gap-1.5">
                <span
                  className={cn(
                    'font-mono font-bold tracking-tight text-[#0057B8] dark:text-[#0EA5E9]',
                    compact ? 'text-xl' : 'text-2xl',
                  )}
                >
                  {kpi.value !== null ? nf.format(kpi.value) : '—'}
                </span>
                {kpi.unit === 'ratio' &&
                kpi.secondaryValue !== null &&
                kpi.secondaryValue !== undefined ? (
                  <span className="font-mono text-sm font-semibold text-slate-500">
                    / {nf.format(kpi.secondaryValue)}
                  </span>
                ) : null}
              </div>

              {kpi.secondaryValue !== null &&
              kpi.secondaryValue !== undefined &&
              kpi.unit !== 'ratio' &&
              secondaryLabel ? (
                <div className="text-right text-[11px] text-slate-500 dark:text-slate-400">
                  <span>{secondaryLabel}: </span>
                  <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                    {nf.format(kpi.secondaryValue)}
                    {kpi.secondaryLabelKey === 'attendanceRate' ? '%' : ''}
                  </span>
                </div>
              ) : null}
            </div>

            {/* Period Comparison Delta or Formula Summary */}
            <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-slate-100 pt-2 text-[11px] dark:border-slate-800/80">
              {kpi.comparison && kpi.comparison.currentValue !== null ? (
                <div className="flex items-center gap-1">
                  {kpi.comparison.trend === 'up' ? (
                    <ArrowUpRight className="h-3.5 w-3.5 text-emerald-600" />
                  ) : kpi.comparison.trend === 'down' ? (
                    <ArrowDownRight className="h-3.5 w-3.5 text-rose-600" />
                  ) : (
                    <Minus className="h-3.5 w-3.5 text-slate-400" />
                  )}
                  <span
                    className={cn(
                      'font-mono font-semibold',
                      kpi.comparison.trend === 'up'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : kpi.comparison.trend === 'down'
                          ? 'text-rose-700 dark:text-rose-400'
                          : 'text-slate-500',
                    )}
                  >
                    {kpi.comparison.deltaValue !== null && kpi.comparison.deltaValue > 0 ? '+' : ''}
                    {kpi.comparison.deltaValue ?? 0}
                    {kpi.comparison.deltaPercent !== null
                      ? ` (${kpi.comparison.deltaPercent > 0 ? '+' : ''}${kpi.comparison.deltaPercent}%)`
                      : ''}
                  </span>
                </div>
              ) : (
                <span className="text-slate-400">
                  {kpi.formula
                    ? `${kpi.formula.numerator}/${kpi.formula.denominator} (${kpi.formula.resultPercent ?? 0}%)`
                    : t.masterDashboard.comparison.noBaseline}
                </span>
              )}

              <div className="flex items-center gap-1">
                {kpi.crossFilterKey && kpi.crossFilterValue && kpi.authorized ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-1.5 text-[11px]"
                    title={t.components.charts.clickHint}
                    onClick={() => onCrossFilter(kpi.crossFilterKey!, kpi.crossFilterValue!)}
                  >
                    <Filter className="h-3 w-3" />
                  </Button>
                ) : null}
                {kpi.drillDownRoute ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-1.5 text-[11px] text-[#0057B8] dark:text-[#0EA5E9]"
                    onClick={() => onDrillDown(kpi.drillDownRoute!)}
                  >
                    <ArrowRight className="h-3 w-3" />
                  </Button>
                ) : null}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
