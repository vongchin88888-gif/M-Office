import * as React from 'react';
import { Badge } from './badge';

export type KnownStatus =
  | 'ACTIVE'
  | 'LOCKED'
  | 'INACTIVE'
  | 'REVOKED'
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'SUBMITTED'
  | 'LOW'
  | 'MEDIUM'
  | 'HIGH'
  | 'CRITICAL'
  | 'INFO'
  | 'WARNING'
  | 'DANGER'
  | 'OK'
  | 'DEGRADED'
  | 'ERROR';

const STATUS_TONE_MAP: Record<KnownStatus, 'info' | 'success' | 'warning' | 'danger' | 'neutral'> =
  {
    ACTIVE: 'success',
    APPROVED: 'success',
    OK: 'success',
    LOW: 'info',
    INFO: 'info',
    SUBMITTED: 'info',
    PENDING: 'warning',
    MEDIUM: 'warning',
    WARNING: 'warning',
    DEGRADED: 'warning',
    LOCKED: 'danger',
    REJECTED: 'danger',
    HIGH: 'danger',
    CRITICAL: 'danger',
    DANGER: 'danger',
    ERROR: 'danger',
    INACTIVE: 'neutral',
    REVOKED: 'neutral',
  };

const DOT_CLASS_MAP: Record<'info' | 'success' | 'warning' | 'danger' | 'neutral', string> = {
  info: 'bg-[#0057B8] dark:bg-sky-400',
  success: 'bg-emerald-500',
  warning: 'bg-amber-500',
  danger: 'bg-rose-500',
  neutral: 'bg-slate-400',
};

export interface StatusBadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  status: string;
  label?: string;
  showDot?: boolean;
  toneOverride?: 'info' | 'success' | 'warning' | 'danger' | 'neutral';
}

export function StatusBadge({
  status,
  label,
  showDot = true,
  toneOverride,
  className,
  ...props
}: StatusBadgeProps) {
  const normalized = status.toUpperCase() as KnownStatus;
  const tone = toneOverride ?? STATUS_TONE_MAP[normalized] ?? 'neutral';

  return (
    <Badge tone={tone} className={className} {...props}>
      {showDot ? <span className={`h-1.5 w-1.5 rounded-full ${DOT_CLASS_MAP[tone]}`} /> : null}
      <span>{label ?? status}</span>
    </Badge>
  );
}
