'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Badge, Button, cn } from '@moffice/ui';
import {
  Bell,
  Briefcase,
  CalendarClock,
  CalendarDays,
  Car,
  CheckSquare,
  Clock,
  FileText,
  FolderKanban,
  Home,
  LayoutGrid,
  Package,
  Settings,
  ShieldCheck,
  Shield,
  UserCheck,
  X,
} from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';

export function EssWorkspaceShell({
  children,
  requiredPermission = 'ess:self:view',
}: {
  children: React.ReactNode;
  requiredPermission?: string;
}) {
  const pathname = usePathname();
  const { t, hasPermission } = useAppContext();
  const [moreOpen, setMoreOpen] = React.useState(false);

  const canViewApprovals =
    hasPermission('approvals:workflow:approve') || hasPermission('approvals:workflow:view');

  const navLinks = React.useMemo(
    () =>
      [
        { href: '/ess', label: t.ess.nav.dashboard, icon: Home, visible: true },
        { href: '/ess/profile', label: t.ess.nav.profile, icon: UserCheck, visible: true },
        { href: '/ess/attendance', label: t.ess.nav.attendance, icon: Clock, visible: true },
        { href: '/ess/timesheet', label: t.ess.nav.timesheet, icon: CalendarClock, visible: true },
        { href: '/ess/leave', label: t.ess.nav.leave, icon: CalendarDays, visible: true },
        { href: '/ess/tasks', label: t.ess.nav.tasks, icon: FolderKanban, visible: true },
        { href: '/ess/documents', label: t.ess.nav.documents, icon: FileText, visible: true },
        {
          href: '/ess/approvals',
          label: t.ess.nav.approvals,
          icon: CheckSquare,
          visible: canViewApprovals,
        },
        { href: '/ess/meetings', label: t.ess.nav.meetings, icon: Briefcase, visible: true },
        { href: '/ess/vehicles', label: t.ess.nav.vehicles, icon: Car, visible: true },
        { href: '/ess/assets', label: t.ess.nav.assets, icon: Package, visible: true },
        { href: '/ess/notifications', label: t.ess.nav.notifications, icon: Bell, visible: true },
        { href: '/ess/preferences', label: t.ess.nav.preferences, icon: Settings, visible: true },
        { href: '/ess/security', label: t.ess.nav.security, icon: ShieldCheck, visible: true },
      ].filter((item) => item.visible),
    [t, canViewApprovals],
  );

  const isActiveHref = (href: string) => {
    if (href === '/ess') return pathname === '/ess';
    if (href === '/ess/leave') {
      return pathname === '/ess/leave' || pathname === '/ess/leave/requests';
    }
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  return (
    <AppShell requiredPermission={requiredPermission}>
      <div className="space-y-4 pb-20 md:pb-4">
        {/* Top Mobile-First ESS Sub-Navigation Strip */}
        <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm dark:border-slate-800 dark:bg-slate-900/90">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Badge tone="info">M12 ESS</Badge>
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                {t.ess.title}
              </span>
            </div>
            <Badge tone="neutral">
              <Shield className="mr-1 h-3 w-3" />
              {t.ess.messages.antiIdorNotice}
            </Badge>
          </div>
          <nav aria-label={t.ess.title} className="flex flex-wrap gap-1.5">
            {navLinks.map((item) => {
              const Icon = item.icon;
              const active = isActiveHref(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    'inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors',
                    active
                      ? 'border-[#0057B8] bg-[#0057B8] text-white dark:border-[#0EA5E9] dark:bg-[#0EA5E9] dark:text-slate-950'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-[#0EA5E9] hover:bg-sky-50/60 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-200 dark:hover:bg-slate-800',
                  )}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        {children}
      </div>

      {/* Mobile Bottom Quick Navigation Bar (<768px) */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95 md:hidden">
        <div className="grid grid-cols-5 gap-1 px-1 py-1.5">
          {[
            { href: '/ess', label: t.ess.nav.dashboard, icon: Home },
            { href: '/ess/attendance', label: t.ess.nav.attendance, icon: Clock },
            { href: '/ess/tasks', label: t.ess.nav.tasks, icon: FolderKanban },
            { href: '/ess/profile', label: t.ess.nav.profile, icon: UserCheck },
          ].map((item) => {
            const Icon = item.icon;
            const active = isActiveHref(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  'flex min-h-[44px] flex-col items-center justify-center rounded-xl px-1 py-1 text-[10px] font-semibold',
                  active
                    ? 'bg-[#0057B8]/10 text-[#0057B8] dark:bg-[#0EA5E9]/15 dark:text-[#0EA5E9]'
                    : 'text-slate-600 dark:text-slate-300',
                )}
              >
                <Icon className="h-4 w-4" />
                <span className="mt-0.5 truncate max-w-full">{item.label}</span>
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            className="flex min-h-[44px] flex-col items-center justify-center rounded-xl px-1 py-1 text-[10px] font-semibold text-slate-600 dark:text-slate-300"
          >
            <LayoutGrid className="h-4 w-4" />
            <span className="mt-0.5 truncate max-w-full">{t.ess.nav.moreMenu}</span>
          </button>
        </div>
      </div>

      {/* Mobile Full ESS Drawer Sheet */}
      {moreOpen ? (
        <div className="fixed inset-0 z-50 flex items-end bg-slate-950/60 md:hidden">
          <div className="w-full rounded-t-3xl border-t border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-bold">{t.ess.title}</span>
              <Button size="sm" variant="ghost" onClick={() => setMoreOpen(false)}>
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="grid max-h-[65vh] grid-cols-2 gap-2 overflow-y-auto pb-2">
              {navLinks.map((item) => {
                const Icon = item.icon;
                const active = isActiveHref(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMoreOpen(false)}
                    className={cn(
                      'flex min-h-[44px] items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium',
                      active
                        ? 'border-[#0057B8] bg-[#0057B8]/10 text-[#0057B8] dark:border-[#0EA5E9] dark:text-[#0EA5E9]'
                        : 'border-slate-200 dark:border-slate-800',
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}
    </AppShell>
  );
}
