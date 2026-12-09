'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatVientianeTimestamp, MODULE_REGISTRY } from '@moffice/config';
import type { ModuleCode, SearchResultItemDto } from '@moffice/types';
import { Badge, Button, Input, StatusBadge, cn } from '@moffice/ui';
import {
  Activity,
  Bell,
  Briefcase,
  Building2,
  CalendarClock,
  Car,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Clock,
  ExternalLink,
  FileText,
  FolderKanban,
  Grid3x3,
  KeyRound,
  Languages,
  LayoutDashboard,
  LayoutGrid,
  LogIn,
  LogOut,
  Megaphone,
  Menu,
  Moon,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Radio,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sun,
  UserCheck,
  Users,
  BarChart3,
  Wrench,
  X,
} from 'lucide-react';
import { getApiBaseUrl, getSwaggerUrl, operationsApi, platformUiApi } from '@/lib/api';
import { useAppContext } from './app-context';

const MODULE_ICONS: Record<ModuleCode, React.ComponentType<{ className?: string }>> = {
  M01: LayoutDashboard,
  M02: Building2,
  M03: Clock,
  M04: CalendarClock,
  M05: FileText,
  M06: FolderKanban,
  M07: ClipboardCheck,
  M08: Package,
  M09: Car,
  M10: Briefcase,
  M11: Megaphone,
  M12: UserCheck,
  M13: BarChart3,
  M14: ShieldAlert,
  M15: Settings,
};

function MOfficeLogo({ collapsed }: { collapsed: boolean }) {
  return (
    <div className="flex items-center gap-3 min-w-0">
      <svg
        viewBox="0 0 40 40"
        className="h-9 w-9 shrink-0"
        role="img"
        aria-label="M-Office LHSE Logo"
      >
        <defs>
          <linearGradient id="mofficeGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#0EA5E9" />
            <stop offset="100%" stopColor="#0057B8" />
          </linearGradient>
        </defs>
        <rect width="40" height="40" rx="11" fill="url(#mofficeGrad)" />
        <path
          d="M10 29V11h4.2l5.8 9.2L25.8 11H30v18h-3.8V18l-6.2 9.4L13.8 18v11H10z"
          fill="#FFFFFF"
        />
      </svg>
      {!collapsed ? (
        <div className="min-w-0">
          <p className="truncate text-base font-bold tracking-tight text-white">M-Office</p>
          <p className="truncate text-[11px] text-sky-300/90">LHSE Enterprise</p>
        </div>
      ) : null}
    </div>
  );
}

export function AppShell({
  children,
  requiredPermission,
  anyRequiredPermissions,
}: {
  children: React.ReactNode;
  requiredPermission?: string;
  anyRequiredPermissions?: string[];
}) {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const {
    locale,
    toggleLocale,
    darkMode,
    toggleDarkMode,
    t,
    user,
    authLoading,
    signOut,
    hasPermission,
  } = useAppContext();

  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = React.useState(false);
  const [sseConnected, setSseConnected] = React.useState(false);

  // Global search state
  const searchInputRef = React.useRef<HTMLInputElement | null>(null);
  const searchWrapperRef = React.useRef<HTMLDivElement | null>(null);
  const [searchQuery, setSearchQuery] = React.useState('');
  const [debouncedQuery, setDebouncedQuery] = React.useState('');
  const [searchOpen, setSearchOpen] = React.useState(false);

  // Notifications & profile dropdown states
  const notifWrapperRef = React.useRef<HTMLDivElement | null>(null);
  const profileWrapperRef = React.useRef<HTMLDivElement | null>(null);
  const [notifOpen, setNotifOpen] = React.useState(false);
  const [profileOpen, setProfileOpen] = React.useState(false);

  const maintenanceQuery = useQuery({
    queryKey: ['public-maintenance-mode'],
    queryFn: operationsApi.getPublicMaintenance,
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: false,
  });
  const maintenanceState = maintenanceQuery.data?.data;

  React.useEffect(() => {
    const saved = window.localStorage.getItem('moffice_sidebar_collapsed');
    if (saved === 'true') setSidebarCollapsed(true);
  }, []);

  const toggleSidebarCollapse = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      window.localStorage.setItem('moffice_sidebar_collapsed', String(next));
      return next;
    });
  };

  // Keyboard shortcuts: Ctrl/Cmd + K for search, Escape to close popovers/drawer
  React.useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        setSearchOpen(true);
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
        setNotifOpen(false);
        setProfileOpen(false);
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  // Outside click closes popovers
  React.useEffect(() => {
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (searchWrapperRef.current && !searchWrapperRef.current.contains(target)) {
        setSearchOpen(false);
      }
      if (notifWrapperRef.current && !notifWrapperRef.current.contains(target)) {
        setNotifOpen(false);
      }
      if (profileWrapperRef.current && !profileWrapperRef.current.contains(target)) {
        setProfileOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, []);

  // Debounce search query
  React.useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(searchQuery.trim()), 200);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  // Live SSE invalidation when authenticated
  React.useEffect(() => {
    if (!user) {
      setSseConnected(false);
      return;
    }
    const source = new EventSource(`${getApiBaseUrl()}/sse/events`, {
      withCredentials: true,
    });
    source.onopen = () => setSseConnected(true);
    source.onerror = () => setSseConnected(false);
    source.addEventListener('module.invalidate', () => {
      void queryClient.invalidateQueries();
    });
    return () => {
      source.close();
      setSseConnected(false);
    };
  }, [user, queryClient]);

  const notificationsQuery = useQuery({
    queryKey: ['shell-notifications'],
    queryFn: () => platformUiApi.notifications(25),
    enabled: Boolean(user),
  });

  const searchResultsQuery = useQuery({
    queryKey: ['global-search', debouncedQuery],
    queryFn: () => platformUiApi.search(debouncedQuery, 12),
    enabled: Boolean(user) && searchOpen && debouncedQuery.length >= 1,
  });

  const handleMarkRead = async (id: string) => {
    await platformUiApi.markNotificationRead(id);
    await queryClient.invalidateQueries({ queryKey: ['shell-notifications'] });
  };

  const handleMarkAllRead = async () => {
    await platformUiApi.markAllNotificationsRead();
    await queryClient.invalidateQueries({ queryKey: ['shell-notifications'] });
  };

  const coreNavItems = React.useMemo(
    () =>
      [
        { href: '/', label: t.nav.foundation, icon: Activity, visible: true },
        {
          href: '/dashboard',
          label: t.modules.M01,
          icon: LayoutDashboard,
          visible: hasPermission('master:dashboard:view') || hasPermission('ess:self:view'),
        },
        {
          href: '/ess',
          label: t.modules.M12,
          icon: UserCheck,
          visible: hasPermission('ess:self:view'),
        },
        {
          href: '/hr',
          label: t.hr.navDirectory,
          icon: Users,
          visible: hasPermission('hr:employee:view'),
        },
        {
          href: '/hr/departments',
          label: t.hr.navDepartments,
          icon: Building2,
          visible: hasPermission('hr:employee:view'),
        },
        {
          href: '/hr/import',
          label: t.hr.navImport,
          icon: FileText,
          visible: hasPermission('hr:import:manage'),
        },
        {
          href: '/hr/kpi',
          label: t.nav.hrKpi,
          icon: Activity,
          visible: hasPermission('hr:kpi:view'),
        },
        {
          href: '/leave',
          label: t.modules.M04,
          icon: CalendarClock,
          visible: hasPermission('leave:request:view'),
        },
        {
          href: '/overtime',
          label: t.nav.overtime,
          icon: Clock,
          visible: hasPermission('overtime:request:view'),
        },
        {
          href: '/attendance',
          label: t.attendance.navDashboard,
          icon: Clock,
          visible: hasPermission('attendance:record:view'),
        },
        {
          href: '/attendance/timesheet',
          label: t.attendance.navTimesheet,
          icon: CalendarClock,
          visible: hasPermission('attendance:record:view'),
        },
        {
          href: '/attendance/schedules',
          label: t.attendance.navSchedules,
          icon: Settings,
          visible: hasPermission('attendance:schedule:manage'),
        },
        {
          href: '/attendance/corrections',
          label: t.attendance.navCorrections,
          icon: ClipboardCheck,
          visible: hasPermission('attendance:record:view'),
        },
        {
          href: '/attendance/import',
          label: t.attendance.navImport,
          icon: FileText,
          visible: hasPermission('attendance:import:manage'),
        },
        {
          href: '/attendance/devices',
          label: t.attendance.navDevices,
          icon: Radio,
          visible: hasPermission('attendance:device:view'),
        },
        {
          href: '/approvals',
          label: t.approvals.title,
          icon: ClipboardCheck,
          visible: hasPermission('approvals:workflow:view'),
        },
        {
          href: '/documents',
          label: t.documents.title,
          icon: FileText,
          visible: hasPermission('documents:record:view'),
        },
        {
          href: '/tasks',
          label: t.tasks.title,
          icon: FolderKanban,
          visible: hasPermission('tasks:item:view'),
        },
        {
          href: '/meetings',
          label: t.meetings.title,
          icon: Briefcase,
          visible: hasPermission('meetings:room:view'),
        },
        {
          href: '/vehicles',
          label: t.vehicles.title,
          icon: Car,
          visible: hasPermission('vehicles:fleet:view'),
        },
        {
          href: '/reports',
          label: t.modules.M13,
          icon: BarChart3,
          visible: hasPermission('reports:analytics:view'),
        },
        {
          href: '/admin/users',
          label: t.nav.users,
          icon: Users,
          visible: hasPermission('admin:users:view'),
        },
        {
          href: '/admin/roles',
          label: t.nav.roles,
          icon: ShieldCheck,
          visible: hasPermission('admin:roles:view'),
        },
        {
          href: '/admin/permissions',
          label: t.nav.permissions,
          icon: Grid3x3,
          visible: hasPermission('admin:roles:view'),
        },
        {
          href: '/admin/operations',
          label: t.nav.operations,
          icon: Wrench,
          visible: hasPermission('admin:users:view') || hasPermission('security:audit:audit'),
        },
        {
          href: '/admin/framework',
          label: t.shell.frameworkLink,
          icon: LayoutGrid,
          visible: hasPermission('admin:users:view'),
        },
        {
          href: '/security/sessions',
          label: t.nav.sessions,
          icon: KeyRound,
          visible: hasPermission('security:sessions:view'),
        },
        {
          href: '/security',
          label: t.nav.audit,
          icon: ShieldAlert,
          visible: hasPermission('security:audit:audit'),
        },
        {
          href: '/ess/security',
          label: t.nav.mySecurity,
          icon: ShieldCheck,
          visible: Boolean(user),
        },
      ].filter((item) => item.visible),
    [t, hasPermission, user],
  );

  const breadcrumbs = React.useMemo(() => {
    const crumbs: Array<{ label: string; href: string }> = [
      { label: t.shell.breadcrumbHome, href: '/' },
    ];
    if (pathname === '/') return crumbs;

    const mapTitle = (path: string): string | null => {
      if (path === '/dashboard') return t.modules.M01;
      if (path === '/reports') return t.modules.M13;
      if (path === '/hr') return t.modules.M02;
      if (path === '/hr/departments') return t.hr.navDepartments;
      if (path === '/hr/import') return t.hr.navImport;
      if (path === '/hr/kpi') return t.nav.hrKpi;
      if (path === '/hr/employees/new') return t.hr.addEmployee;
      if (path === '/leave') return t.modules.M04;
      if (path === '/overtime') return t.nav.overtime;
      if (path === '/attendance') return t.modules.M03;
      if (path === '/attendance/timesheet') return t.attendance.navTimesheet;
      if (path === '/attendance/schedules') return t.attendance.navSchedules;
      if (path === '/attendance/corrections') return t.attendance.navCorrections;
      if (path === '/attendance/import') return t.attendance.navImport;
      if (path === '/attendance/devices') return t.attendance.navDevices;
      if (path === '/approvals') return t.approvals.title;
      if (path === '/documents') return t.documents.title;
      if (path === '/tasks') return t.tasks.title;
      if (path === '/meetings') return t.meetings.title;
      if (path.startsWith('/meetings/')) return t.meetings.detailTitle;
      if (path === '/vehicles') return t.vehicles.title;
      if (path.startsWith('/vehicles/')) return t.vehicles.detailTitle;
      if (path === '/admin') return t.modules.M15;
      if (path === '/admin/users') return t.nav.users;
      if (path === '/admin/roles') return t.nav.roles;
      if (path === '/admin/permissions') return t.nav.permissions;
      if (path === '/admin/operations') return t.nav.operations;
      if (path === '/admin/framework') return t.shell.frameworkLink;
      if (path === '/security') return t.nav.audit;
      if (path === '/security/sessions') return t.nav.sessions;
      if (path === '/ess') return t.modules.M12;
      if (path === '/ess/profile') return t.ess.nav.profile;
      if (path === '/ess/attendance') return t.ess.nav.attendance;
      if (path === '/ess/timesheet') return t.ess.nav.timesheet;
      if (path === '/ess/leave' || path === '/ess/leave/requests') return t.ess.nav.leave;
      if (path === '/ess/tasks') return t.ess.nav.tasks;
      if (path === '/ess/documents') return t.ess.nav.documents;
      if (path === '/ess/approvals') return t.ess.nav.approvals;
      if (path === '/ess/meetings') return t.ess.nav.meetings;
      if (path === '/ess/vehicles') return t.ess.nav.vehicles;
      if (path === '/ess/assets') return t.ess.nav.assets;
      if (path === '/ess/notifications') return t.ess.nav.notifications;
      if (path === '/ess/preferences') return t.ess.nav.preferences;
      if (path === '/ess/security') return t.nav.mySecurity;
      const mod = MODULE_REGISTRY.find((m) => m.route === path);
      if (mod) return `${mod.code} · ${t.modules[mod.code]}`;
      return null;
    };

    const segments = pathname.split('/').filter(Boolean);
    let accum = '';
    for (const seg of segments) {
      accum += `/${seg}`;
      const label = mapTitle(accum) ?? seg;
      crumbs.push({ label, href: accum });
    }
    return crumbs;
  }, [pathname, t]);

  const handleLogout = async () => {
    setProfileOpen(false);
    await signOut();
    router.push('/login');
  };

  const renderSidebar = (isMobileDrawer: boolean) => {
    const compact = !isMobileDrawer && sidebarCollapsed;
    return (
      <div className="flex h-full flex-col bg-[#10233F] text-slate-100">
        <div
          className={cn(
            'flex items-center border-b border-white/10 py-4',
            compact ? 'justify-center px-2' : 'justify-between px-4',
          )}
        >
          <Link href="/" onClick={() => setMobileMenuOpen(false)}>
            <MOfficeLogo collapsed={compact} />
          </Link>
          {isMobileDrawer ? (
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label={t.app.closeMenu}
              className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10"
            >
              <X className="h-5 w-5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={toggleSidebarCollapse}
              aria-expanded={!sidebarCollapsed}
              aria-label={sidebarCollapsed ? t.shell.expandSidebar : t.shell.collapseSidebar}
              title={sidebarCollapsed ? t.shell.expandSidebar : t.shell.collapseSidebar}
              data-testid="sidebar-collapse-btn"
              className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hidden lg:inline-flex cursor-pointer"
            >
              {compact ? (
                <PanelLeftOpen className="h-4 w-4" />
              ) : (
                <PanelLeftClose className="h-4 w-4" />
              )}
            </button>
          )}
        </div>

        <nav
          className="flex-1 overflow-y-auto px-2.5 py-4 space-y-5"
          aria-label={t.nav.modulesTitle}
        >
          <div>
            {!compact ? (
              <p className="mb-2 px-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                {t.nav.authGroup}
              </p>
            ) : null}
            <div className="space-y-1">
              {coreNavItems.map((item) => {
                const Icon = item.icon;
                const active = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileMenuOpen(false)}
                    title={compact ? item.label : undefined}
                    aria-label={item.label}
                    className={cn(
                      'flex items-center rounded-xl px-3 py-2 text-xs font-medium transition-colors',
                      compact ? 'justify-center' : 'gap-2.5',
                      active
                        ? 'bg-[#0057B8] text-white shadow-sm'
                        : 'text-slate-300 hover:bg-white/10 hover:text-white',
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    {!compact ? <span className="truncate">{item.label}</span> : null}
                  </Link>
                );
              })}
            </div>
          </div>

          <div>
            {!compact ? (
              <p className="mb-2 px-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                {t.shell.allModulesGroup}
              </p>
            ) : null}
            <div className="space-y-0.5">
              {MODULE_REGISTRY.map((mod) => {
                const Icon = MODULE_ICONS[mod.code];
                const active = pathname === mod.route;
                const label = `${mod.code} · ${t.modules[mod.code]}`;
                return (
                  <Link
                    key={mod.code}
                    href={mod.route}
                    onClick={() => setMobileMenuOpen(false)}
                    title={compact ? label : undefined}
                    aria-label={label}
                    className={cn(
                      'flex items-center rounded-xl px-3 py-2 text-xs transition-colors',
                      compact ? 'justify-center' : 'justify-between gap-2',
                      active
                        ? 'bg-[#0EA5E9]/20 text-sky-300 font-semibold'
                        : 'text-slate-300/90 hover:bg-white/10 hover:text-white',
                    )}
                  >
                    <span className={cn('flex items-center min-w-0', !compact && 'gap-2.5')}>
                      <Icon className="h-4 w-4 shrink-0" />
                      {!compact ? <span className="truncate">{label}</span> : null}
                    </span>
                  </Link>
                );
              })}
            </div>
          </div>
        </nav>

        <div className="border-t border-white/10 p-3">
          <a
            href={getSwaggerUrl()}
            target="_blank"
            rel="noreferrer"
            title={t.nav.apiDocs}
            className={cn(
              'flex items-center rounded-xl bg-white/10 px-3 py-2 text-xs font-medium text-white hover:bg-white/15 transition-colors',
              compact ? 'justify-center' : 'justify-between',
            )}
          >
            {!compact ? <span>{t.nav.apiDocs}</span> : null}
            <ExternalLink className="h-4 w-4 text-[#0EA5E9] shrink-0" />
          </a>
        </div>
      </div>
    );
  };

  const unreadCount = notificationsQuery.data?.data.unreadCount ?? 0;
  const notificationsList = notificationsQuery.data?.data.items ?? [];
  const searchResults = searchResultsQuery.data?.data.results ?? [];

  const hasAnyPerm =
    !anyRequiredPermissions ||
    anyRequiredPermissions.length === 0 ||
    anyRequiredPermissions.some((perm) => hasPermission(perm));
  const isMissingPermission =
    !authLoading &&
    ((Boolean(requiredPermission) && (!user || !hasPermission(requiredPermission!))) ||
      (Boolean(anyRequiredPermissions?.length) && (!user || !hasAnyPerm)));

  return (
    <div className="min-h-screen flex bg-[#F1F5F9] dark:bg-[#0B1324] overflow-x-hidden">
      <aside
        className={cn(
          'hidden lg:block lg:shrink-0 transition-all duration-200',
          sidebarCollapsed ? 'lg:w-20' : 'lg:w-72',
        )}
      >
        {renderSidebar(false)}
      </aside>

      {mobileMenuOpen ? (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-72 max-w-[85vw]">{renderSidebar(true)}</div>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-slate-200/80 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur px-4 py-2.5 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Left: Mobile Drawer Button + Breadcrumb + Live Tag */}
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label={t.app.openMenu}
                data-testid="mobile-menu-btn"
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 lg:hidden"
              >
                <Menu className="h-5 w-5" />
              </button>

              <div className="min-w-0">
                <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1 text-xs">
                  {breadcrumbs.map((crumb, idx) => (
                    <React.Fragment key={crumb.href}>
                      {idx > 0 ? <ChevronRight className="h-3.5 w-3.5 text-slate-400" /> : null}
                      {idx === breadcrumbs.length - 1 ? (
                        <span className="truncate font-semibold text-slate-900 dark:text-slate-100">
                          {crumb.label}
                        </span>
                      ) : (
                        <Link
                          href={crumb.href}
                          className="truncate text-slate-500 hover:text-[#0057B8] dark:text-slate-400 dark:hover:text-[#0EA5E9]"
                        >
                          {crumb.label}
                        </Link>
                      )}
                    </React.Fragment>
                  ))}
                </nav>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <span>{t.app.timezoneLabel}</span>
                  {sseConnected ? (
                    <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                      <Radio className="h-3 w-3" />
                      {t.app.liveConnected}
                    </span>
                  ) : null}
                </div>
              </div>
            </div>

            {/* Center: Permission-Aware Global Search */}
            <div
              ref={searchWrapperRef}
              className="relative w-full sm:w-72 md:w-80 order-last sm:order-none"
            >
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <Input
                  ref={searchInputRef}
                  value={searchQuery}
                  onFocus={() => setSearchOpen(true)}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setSearchOpen(true);
                  }}
                  placeholder={t.shell.globalSearchPlaceholder}
                  aria-label={t.shell.globalSearchPlaceholder}
                  data-testid="global-search-input"
                  className="h-9 pl-9 pr-3 text-xs"
                />
              </div>

              {searchOpen ? (
                <div
                  role="listbox"
                  className="absolute left-0 right-0 z-50 mt-1.5 max-h-80 overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-2 shadow-xl"
                >
                  {!user ? (
                    <p className="px-3 py-3 text-xs text-slate-500">
                      {t.shell.globalSearchSignInRequired}
                    </p>
                  ) : debouncedQuery.length === 0 ? (
                    <p className="px-3 py-3 text-xs text-slate-500">{t.shell.globalSearchPrompt}</p>
                  ) : searchResultsQuery.isLoading ? (
                    <p className="px-3 py-3 text-xs text-slate-500">{t.app.loading}</p>
                  ) : searchResults.length === 0 ? (
                    <p className="px-3 py-3 text-xs text-slate-500">{t.shell.globalSearchEmpty}</p>
                  ) : (
                    <div className="space-y-1">
                      {searchResults.map((item: SearchResultItemDto) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            setSearchOpen(false);
                            setSearchQuery('');
                            router.push(item.route);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                              {locale === 'lo' ? item.titleLo : item.titleEn}
                            </p>
                            <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                              {locale === 'lo' ? item.subtitleLo : item.subtitleEn}
                            </p>
                          </div>
                          <Badge tone="neutral" className="shrink-0 text-[10px]">
                            {t.shell.searchCategories[item.category]}
                          </Badge>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : null}
            </div>

            {/* Right Controls: Language, Theme, Notification Center, Profile Menu */}
            <div className="flex items-center gap-1.5 sm:gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={toggleLocale}
                data-testid="locale-toggle"
                aria-label={t.app.languageLabel}
              >
                <Languages className="h-4 w-4 text-[#0057B8]" />
                <span>{locale === 'lo' ? 'LO / EN' : 'EN / LO'}</span>
              </Button>

              <Button
                variant="outline"
                size="sm"
                onClick={toggleDarkMode}
                data-testid="theme-toggle"
                aria-label={t.shell.themeToggleLabel}
              >
                {darkMode ? (
                  <Sun className="h-4 w-4 text-amber-400" />
                ) : (
                  <Moon className="h-4 w-4 text-slate-700" />
                )}
              </Button>

              {user ? (
                <>
                  {/* Notification Bell */}
                  <div ref={notifWrapperRef} className="relative">
                    <Button
                      variant="outline"
                      size="sm"
                      aria-haspopup="menu"
                      aria-expanded={notifOpen}
                      aria-label={t.shell.notificationsTitle}
                      data-testid="notifications-bell-btn"
                      onClick={() => {
                        setNotifOpen((prev) => !prev);
                        setProfileOpen(false);
                      }}
                      className="relative"
                    >
                      <Bell className="h-4 w-4" />
                      {unreadCount > 0 ? (
                        <span
                          data-testid="notifications-unread-badge"
                          className="ml-0.5 inline-flex min-w-5 h-5 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white"
                        >
                          {unreadCount}
                        </span>
                      ) : null}
                    </Button>

                    {notifOpen ? (
                      <div
                        role="menu"
                        className="absolute right-0 z-50 mt-2 w-80 sm:w-96 max-w-[calc(100vw-2rem)] rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl overflow-hidden"
                      >
                        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-4 py-3">
                          <div>
                            <p className="text-xs font-bold">{t.shell.notificationsTitle}</p>
                            <p className="text-[11px] text-slate-500">
                              {t.shell.unreadCountLabel}: {unreadCount}
                            </p>
                          </div>
                          {unreadCount > 0 ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => void handleMarkAllRead()}
                              className="h-7 px-2 text-[11px]"
                            >
                              <CheckCheck className="h-3.5 w-3.5" />
                              <span>{t.shell.markAllRead}</span>
                            </Button>
                          ) : null}
                        </div>

                        <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                          {notificationsList.length === 0 ? (
                            <p className="px-4 py-6 text-center text-xs text-slate-500">
                              {t.shell.noNotifications}
                            </p>
                          ) : (
                            notificationsList.map((n) => (
                              <div
                                key={n.id}
                                className={cn(
                                  'px-4 py-3 text-xs space-y-1',
                                  !n.isRead && 'bg-sky-50/50 dark:bg-sky-950/20',
                                )}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <p className="font-semibold text-slate-900 dark:text-slate-100">
                                    {locale === 'lo' ? n.titleLo : n.titleEn}
                                  </p>
                                  <StatusBadge
                                    status={n.severity}
                                    label={t.severities[n.severity]}
                                  />
                                </div>
                                <p className="text-slate-600 dark:text-slate-300">
                                  {locale === 'lo' ? n.messageLo : n.messageEn}
                                </p>
                                <div className="flex items-center justify-between pt-1 text-[11px] text-slate-400">
                                  <span>{formatVientianeTimestamp(n.createdAt, locale)}</span>
                                  <div className="flex items-center gap-2">
                                    {n.linkRoute ? (
                                      <Link
                                        href={n.linkRoute}
                                        onClick={() => {
                                          setNotifOpen(false);
                                          if (!n.isRead) void handleMarkRead(n.id);
                                        }}
                                        className="font-medium text-[#0057B8] dark:text-[#0EA5E9] hover:underline"
                                      >
                                        {n.linkRoute}
                                      </Link>
                                    ) : null}
                                    {!n.isRead ? (
                                      <button
                                        type="button"
                                        onClick={() => void handleMarkRead(n.id)}
                                        title={t.shell.markRead}
                                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[#0057B8] hover:bg-sky-100 dark:hover:bg-sky-900/40 cursor-pointer"
                                      >
                                        <Check className="h-3 w-3" />
                                        <span>{t.shell.markRead}</span>
                                      </button>
                                    ) : null}
                                  </div>
                                </div>
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    ) : null}
                  </div>

                  {/* User Profile Menu */}
                  <div ref={profileWrapperRef} className="relative">
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-haspopup="menu"
                      aria-expanded={profileOpen}
                      aria-label={t.shell.profileMenu}
                      data-testid="user-profile-menu-btn"
                      onClick={() => {
                        setProfileOpen((prev) => !prev);
                        setNotifOpen(false);
                      }}
                    >
                      <span className="max-w-28 truncate">
                        {locale === 'lo' ? user.displayNameLo : user.displayNameEn}
                      </span>
                      <ChevronDown className="h-3.5 w-3.5 opacity-80" />
                    </Button>

                    {profileOpen ? (
                      <div
                        role="menu"
                        className="absolute right-0 z-50 mt-2 w-72 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 shadow-xl space-y-3"
                      >
                        <div className="border-b border-slate-200 dark:border-slate-800 pb-2.5">
                          <p className="truncate text-sm font-bold">
                            {locale === 'lo' ? user.displayNameLo : user.displayNameEn}
                          </p>
                          <p className="truncate text-xs text-slate-500">{user.email}</p>
                          <div className="mt-2 flex flex-wrap gap-1">
                            {user.departmentCode ? (
                              <Badge tone="info">{user.departmentCode}</Badge>
                            ) : null}
                            {user.roles.map((r) => (
                              <Badge key={r.id} tone="neutral">
                                {r.code}
                              </Badge>
                            ))}
                          </div>
                        </div>

                        <div className="space-y-1 text-xs">
                          <Link
                            href="/ess/security"
                            onClick={() => setProfileOpen(false)}
                            className="flex items-center gap-2 rounded-xl px-3 py-2 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <ShieldCheck className="h-4 w-4 text-[#0057B8]" />
                            <span>{t.nav.mySecurity}</span>
                          </Link>
                          <button
                            type="button"
                            onClick={() => {
                              void handleLogout();
                            }}
                            data-testid="logout-btn"
                            className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                          >
                            <LogOut className="h-4 w-4" />
                            <span>{t.nav.logout}</span>
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                </>
              ) : (
                <Link href="/login">
                  <Button variant="primary" size="sm" data-testid="signin-link">
                    <LogIn className="h-4 w-4" />
                    <span>{t.nav.signIn}</span>
                  </Button>
                </Link>
              )}
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6">
          {maintenanceState?.enabled ? (
            <div
              data-testid="maintenance-banner"
              className="mb-4 flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-100"
            >
              <Wrench className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="space-y-0.5">
                <p className="font-semibold">{t.adminOperations.maintenanceBannerTitle}</p>
                <p className="text-xs opacity-90">
                  {locale === 'lo' ? maintenanceState.noticeLo : maintenanceState.noticeEn}
                  {maintenanceState.estimatedEndAtUtc
                    ? ` · ${formatVientianeTimestamp(maintenanceState.estimatedEndAtUtc, locale)}`
                    : ''}
                </p>
              </div>
            </div>
          ) : null}
          {isMissingPermission ? (
            <div className="mx-auto max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center shadow-sm">
              <ShieldAlert className="mx-auto h-10 w-10 text-amber-500" />
              <h2 className="mt-3 text-lg font-bold">{t.auth.unauthorizedTitle}</h2>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                {t.auth.unauthorizedDesc}
              </p>
              {!user ? (
                <div className="mt-4">
                  <Link href="/login">
                    <Button variant="primary">{t.nav.signIn}</Button>
                  </Link>
                </div>
              ) : null}
            </div>
          ) : (
            children
          )}
        </main>
      </div>
    </div>
  );
}
