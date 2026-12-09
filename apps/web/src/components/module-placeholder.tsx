'use client';

import * as React from 'react';
import Link from 'next/link';
import { MODULE_REGISTRY } from '@moffice/config';
import type { ModuleCode } from '@moffice/types';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from '@moffice/ui';
import { ArrowRight, Clock, Layers } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';

export interface SubPageLink {
  href: string;
  label: string;
  requiredPermission?: string;
}

export function ModulePlaceholderPage({
  moduleCode,
  requiredPermission,
  subPages = [],
}: {
  moduleCode: ModuleCode;
  requiredPermission?: string;
  subPages?: SubPageLink[];
}) {
  const { t, hasPermission } = useAppContext();
  const meta = MODULE_REGISTRY.find((m) => m.code === moduleCode);
  const visibleSubPages = subPages.filter(
    (s) => !s.requiredPermission || hasPermission(s.requiredPermission),
  );

  return (
    <AppShell requiredPermission={requiredPermission}>
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Badge tone="info">{moduleCode}</Badge>
              <Badge tone="warning" data-testid="module-not-implemented-badge">
                {t.shell.modulePlaceholderBadge}
              </Badge>
            </div>
            <h1 className="mt-2 text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">
              {t.modules[moduleCode]}
            </h1>
            <p className="mt-1 text-xs font-mono text-slate-500 dark:text-slate-400">
              {meta?.route} · {meta?.apiPrefix}
            </p>
          </div>
          {meta ? (
            <Badge tone="neutral">
              <Clock className="h-3.5 w-3.5" />
              <span>
                {t.shell.plannedPhaseLabel}: {meta.phase}
              </span>
            </Badge>
          ) : null}
        </div>

        <Card className="border-amber-200 dark:border-amber-900/60">
          <CardContent className="flex flex-col gap-4 py-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-300">
                <Layers className="h-6 w-6" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {t.shell.modulePlaceholderTitle}
                </h2>
                <p className="mt-1 max-w-2xl text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                  {t.shell.modulePlaceholderDesc}
                </p>
              </div>
            </div>
            <Link href="/" className="shrink-0">
              <Button variant="outline" size="sm">
                <span>{t.shell.backToFoundation}</span>
              </Button>
            </Link>
          </CardContent>
        </Card>

        {visibleSubPages.length > 0 ? (
          <Card>
            <CardHeader>
              <CardTitle className="text-sm sm:text-base">
                {t.shell.implementedSubpagesTitle}
              </CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {visibleSubPages.map((sub) => (
                <Link
                  key={sub.href}
                  href={sub.href}
                  className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 px-4 py-3 text-sm font-medium hover:border-[#0EA5E9] hover:bg-sky-50/40 dark:hover:bg-sky-950/30 transition-colors"
                >
                  <span>{sub.label}</span>
                  <ArrowRight className="h-4 w-4 text-[#0057B8] dark:text-[#0EA5E9]" />
                </Link>
              ))}
            </CardContent>
          </Card>
        ) : null}
      </div>
    </AppShell>
  );
}
