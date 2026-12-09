'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { HrDepartmentDto, HrPositionDto, OrgChartDepartmentNode } from '@moffice/types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  FormDialog,
  Input,
  Select,
  SkeletonLoader,
  StatusBadge,
} from '@moffice/ui';
import {
  Briefcase,
  Building2,
  ChevronDown,
  ChevronRight,
  Network,
  Pencil,
  Plus,
  UserCheck,
  Users,
} from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';
import { ApiClientError, hrApi } from '@/lib/api';

type OrgTab = 'chart' | 'departments' | 'positions';

function OrgDepartmentBranch({
  node,
  locale,
  expandedIds,
  onToggle,
  headcountLabel,
  headLabel,
  noHeadLabel,
}: {
  node: OrgChartDepartmentNode;
  locale: 'lo' | 'en';
  expandedIds: Set<string>;
  onToggle: (id: string) => void;
  headcountLabel: string;
  headLabel: string;
  noHeadLabel: string;
}) {
  const isExpanded = expandedIds.has(node.id);

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => onToggle(node.id)}
          className="flex items-center gap-2 text-left cursor-pointer"
        >
          {isExpanded ? (
            <ChevronDown className="h-4 w-4 text-[#0057B8]" />
          ) : (
            <ChevronRight className="h-4 w-4 text-slate-400" />
          )}
          <Building2 className="h-4 w-4 text-[#0057B8] dark:text-[#0EA5E9]" />
          <div>
            <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
              {node.code} · {locale === 'lo' ? node.nameLo : node.nameEn}
            </p>
            <p className="text-xs text-slate-500">
              {headLabel}:{' '}
              {node.head ? (
                <Link
                  href={`/hr/employees/${node.head.id}`}
                  className="font-semibold text-[#0057B8] dark:text-[#0EA5E9] hover:underline"
                >
                  {node.head.employeeCode} ·{' '}
                  {locale === 'lo' ? node.head.fullNameLo : node.head.fullNameEn}
                </Link>
              ) : (
                noHeadLabel
              )}
            </p>
          </div>
        </button>

        <Badge tone="info">
          <Users className="h-3 w-3" />
          <span>
            {node.employeeCount} {headcountLabel}
          </span>
        </Badge>
      </div>

      {isExpanded ? (
        <div className="mt-4 space-y-4 border-l-2 border-[#0EA5E9]/40 pl-4 ml-2">
          {node.employees.length > 0 ? (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {node.employees.map((emp) => (
                <Link
                  key={emp.id}
                  href={`/hr/employees/${emp.id}`}
                  className="flex items-center justify-between rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 px-3 py-2 text-xs hover:border-[#0EA5E9]"
                >
                  <div className="min-w-0 pr-2">
                    <p className="truncate font-semibold">
                      {emp.employeeCode} · {locale === 'lo' ? emp.fullNameLo : emp.fullNameEn}
                    </p>
                    <p className="truncate text-[11px] text-slate-500">
                      {(locale === 'lo' ? emp.positionTitleLo : emp.positionTitleEn) ?? '-'}
                    </p>
                  </div>
                  <StatusBadge status={emp.employmentStatus} />
                </Link>
              ))}
            </div>
          ) : null}

          {node.children.length > 0 ? (
            <div className="space-y-3">
              {node.children.map((child) => (
                <OrgDepartmentBranch
                  key={child.id}
                  node={child}
                  locale={locale}
                  expandedIds={expandedIds}
                  onToggle={onToggle}
                  headcountLabel={headcountLabel}
                  headLabel={headLabel}
                  noHeadLabel={noHeadLabel}
                />
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export default function HrDepartmentsAndOrgPage() {
  const { locale, t, hasPermission } = useAppContext();
  const queryClient = useQueryClient();

  const [tab, setTab] = React.useState<OrgTab>('chart');
  const [expandedIds, setExpandedIds] = React.useState<Set<string>>(new Set());
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  // Department Modal state
  const [deptModalOpen, setDeptModalOpen] = React.useState(false);
  const [editingDept, setEditingDept] = React.useState<HrDepartmentDto | null>(null);
  const [deptCode, setDeptCode] = React.useState('');
  const [deptNameLo, setDeptNameLo] = React.useState('');
  const [deptNameEn, setDeptNameEn] = React.useState('');
  const [deptParentId, setDeptParentId] = React.useState('');
  const [deptHeadId, setDeptHeadId] = React.useState('');
  const [clearPlaceholder, setClearPlaceholder] = React.useState(true);

  // Position Modal state
  const [posModalOpen, setPosModalOpen] = React.useState(false);
  const [editingPos, setEditingPos] = React.useState<HrPositionDto | null>(null);
  const [posCode, setPosCode] = React.useState('');
  const [posTitleLo, setPosTitleLo] = React.useState('');
  const [posTitleEn, setPosTitleEn] = React.useState('');
  const [posDeptId, setPosDeptId] = React.useState('');
  const [posGradeId, setPosGradeId] = React.useState('');

  const orgChartQuery = useQuery({
    queryKey: ['hr-org-chart'],
    queryFn: () => hrApi.orgChart(),
    enabled: hasPermission('hr:employee:view'),
  });
  const deptsQuery = useQuery({
    queryKey: ['hr-departments'],
    queryFn: () => hrApi.departments(),
    enabled: hasPermission('hr:employee:view'),
  });
  const posQuery = useQuery({
    queryKey: ['hr-positions'],
    queryFn: () => hrApi.positions(),
    enabled: hasPermission('hr:employee:view'),
  });
  const gradesQuery = useQuery({
    queryKey: ['hr-job-grades'],
    queryFn: () => hrApi.jobGrades(),
    enabled: hasPermission('hr:employee:view'),
  });
  const empPickerQuery = useQuery({
    queryKey: ['hr-employees-picker'],
    queryFn: () => hrApi.employeesPicker(),
    enabled: hasPermission('hr:department:manage'),
  });

  const orgNodes = React.useMemo(() => orgChartQuery.data?.data ?? [], [orgChartQuery.data]);
  const departments = deptsQuery.data?.data ?? [];
  const positions = posQuery.data?.data ?? [];
  const grades = gradesQuery.data?.data ?? [];
  const empOptions = empPickerQuery.data?.data ?? [];

  React.useEffect(() => {
    if (orgNodes.length > 0 && expandedIds.size === 0) {
      setExpandedIds(new Set(orgNodes.map((n) => n.id)));
    }
  }, [orgNodes, expandedIds.size]);

  const toggleNode = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const expandAll = () => {
    const collect = (nodes: OrgChartDepartmentNode[]): string[] =>
      nodes.flatMap((n) => [n.id, ...collect(n.children)]);
    setExpandedIds(new Set(collect(orgNodes)));
  };

  const openDeptModal = (dept: HrDepartmentDto | null) => {
    setEditingDept(dept);
    setDeptCode(dept?.code ?? '');
    setDeptNameLo(dept?.nameLo ?? '');
    setDeptNameEn(dept?.nameEn ?? '');
    setDeptParentId(dept?.parentId ?? '');
    setDeptHeadId(dept?.headEmployeeId ?? '');
    setClearPlaceholder(!dept?.isPlaceholder);
    setDeptModalOpen(true);
  };

  const handleSaveDept = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      if (editingDept) {
        await hrApi.updateDepartment(editingDept.id, {
          nameLo: deptNameLo.trim(),
          nameEn: deptNameEn.trim(),
          parentId: deptParentId || null,
          headEmployeeId: deptHeadId || null,
          isPlaceholder: !clearPlaceholder,
        });
      } else {
        await hrApi.createDepartment({
          code: deptCode.trim().toUpperCase(),
          nameLo: deptNameLo.trim(),
          nameEn: deptNameEn.trim(),
          parentId: deptParentId || null,
          headEmployeeId: deptHeadId || null,
        });
      }
      setDeptModalOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['hr-departments'] });
      await queryClient.invalidateQueries({ queryKey: ['hr-org-chart'] });
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  const openPosModal = (pos: HrPositionDto | null) => {
    setEditingPos(pos);
    setPosCode(pos?.code ?? '');
    setPosTitleLo(pos?.titleLo ?? '');
    setPosTitleEn(pos?.titleEn ?? '');
    setPosDeptId(pos?.departmentId ?? '');
    setPosGradeId(pos?.jobGradeId ?? '');
    setPosModalOpen(true);
  };

  const handleSavePos = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      if (editingPos) {
        await hrApi.updatePosition(editingPos.id, {
          titleLo: posTitleLo.trim(),
          titleEn: posTitleEn.trim(),
          departmentId: posDeptId || null,
          jobGradeId: posGradeId || null,
        });
      } else {
        await hrApi.createPosition({
          code: posCode.trim().toUpperCase(),
          titleLo: posTitleLo.trim(),
          titleEn: posTitleEn.trim(),
          departmentId: posDeptId || null,
          jobGradeId: posGradeId || null,
        });
      }
      setPosModalOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['hr-positions'] });
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  return (
    <AppShell requiredPermission="hr:employee:view">
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold">{t.hr.org.title}</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">{t.hr.org.subtitle}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {tab === 'departments' && hasPermission('hr:department:manage') ? (
              <Button variant="primary" size="sm" onClick={() => openDeptModal(null)}>
                <Plus className="h-4 w-4" />
                <span>{t.hr.org.createDepartment}</span>
              </Button>
            ) : null}
            {tab === 'positions' && hasPermission('hr:position:manage') ? (
              <Button variant="primary" size="sm" onClick={() => openPosModal(null)}>
                <Plus className="h-4 w-4" />
                <span>{t.hr.org.createPosition}</span>
              </Button>
            ) : null}
          </div>
        </div>

        {errorMsg ? (
          <ErrorState
            title={t.components.states.errorTitle}
            description={errorMsg}
            retryLabel={t.components.states.retryButton}
            onRetry={() => setErrorMsg(null)}
          />
        ) : null}

        <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
          <Button
            variant={tab === 'chart' ? 'primary' : 'outline'}
            size="sm"
            onClick={() => setTab('chart')}
          >
            <Network className="h-4 w-4" />
            <span>{t.hr.org.orgChartTab}</span>
          </Button>
          <Button
            variant={tab === 'departments' ? 'primary' : 'outline'}
            size="sm"
            onClick={() => setTab('departments')}
          >
            <Building2 className="h-4 w-4" />
            <span>{t.hr.org.departmentsTab}</span>
          </Button>
          <Button
            variant={tab === 'positions' ? 'primary' : 'outline'}
            size="sm"
            onClick={() => setTab('positions')}
          >
            <Briefcase className="h-4 w-4" />
            <span>{t.hr.org.positionsTab}</span>
          </Button>
        </div>

        {tab === 'chart' ? (
          <div className="space-y-4">
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={expandAll}>
                {t.hr.org.expandAll}
              </Button>
              <Button variant="outline" size="sm" onClick={() => setExpandedIds(new Set())}>
                {t.hr.org.collapseAll}
              </Button>
            </div>

            {orgChartQuery.isLoading ? (
              <SkeletonLoader variant="card" rows={4} />
            ) : orgNodes.length === 0 ? (
              <EmptyState title={t.app.noData} />
            ) : (
              <div className="space-y-4">
                {orgNodes.map((rootNode) => (
                  <OrgDepartmentBranch
                    key={rootNode.id}
                    node={rootNode}
                    locale={locale}
                    expandedIds={expandedIds}
                    onToggle={toggleNode}
                    headcountLabel={t.hr.org.headcount}
                    headLabel={t.hr.org.deptHead}
                    noHeadLabel={t.hr.org.noHead}
                  />
                ))}
              </div>
            )}
          </div>
        ) : null}

        {tab === 'departments' ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {departments.map((d) => (
              <Card key={d.id}>
                <CardHeader className="flex flex-row items-start justify-between gap-2">
                  <div>
                    <CardTitle className="text-base">
                      {d.code} · {locale === 'lo' ? d.nameLo : d.nameEn}
                    </CardTitle>
                    <p className="text-xs text-slate-500">
                      {locale === 'lo' ? d.nameEn : d.nameLo}
                    </p>
                  </div>
                  {hasPermission('hr:department:manage') ? (
                    <Button variant="outline" size="sm" onClick={() => openDeptModal(d)}>
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                  ) : null}
                </CardHeader>
                <CardContent className="space-y-2 text-xs">
                  <div className="flex flex-wrap gap-2">
                    <Badge tone={d.isPlaceholder ? 'warning' : 'success'}>
                      {d.isPlaceholder ? 'Placeholder' : 'Configured'}
                    </Badge>
                    <Badge tone="info">
                      {d.employeeCount} {t.hr.org.headcount}
                    </Badge>
                    {d.parentCode ? <Badge tone="neutral">{d.parentCode}</Badge> : null}
                  </div>
                  <p className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                    <UserCheck className="h-3.5 w-3.5 text-[#0057B8]" />
                    <span>
                      {t.hr.org.deptHead}:{' '}
                      {d.headEmployeeId
                        ? `${d.headEmployeeCode} · ${
                            locale === 'lo' ? d.headEmployeeNameLo : d.headEmployeeNameEn
                          }`
                        : t.hr.org.noHead}
                    </span>
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>
        ) : null}

        {tab === 'positions' ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {positions.map((p) => (
              <Card key={p.id}>
                <CardHeader className="flex flex-row items-start justify-between gap-2">
                  <div>
                    <CardTitle className="text-sm font-bold">
                      {p.code} · {locale === 'lo' ? p.titleLo : p.titleEn}
                    </CardTitle>
                    <p className="text-xs text-slate-500">
                      {locale === 'lo' ? p.titleEn : p.titleLo}
                    </p>
                  </div>
                  {hasPermission('hr:position:manage') ? (
                    <Button variant="outline" size="sm" onClick={() => openPosModal(p)}>
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                  ) : null}
                </CardHeader>
                <CardContent className="flex flex-wrap gap-2 text-xs">
                  {p.departmentCode ? <Badge tone="info">{p.departmentCode}</Badge> : null}
                  {p.jobGradeCode ? (
                    <Badge tone="neutral">
                      {locale === 'lo' ? p.jobGradeNameLo : p.jobGradeNameEn}
                    </Badge>
                  ) : null}
                  <Badge tone="success">
                    {p.employeeCount} {t.hr.org.headcount}
                  </Badge>
                </CardContent>
              </Card>
            ))}
          </div>
        ) : null}
      </div>

      {/* Department Modal */}
      <FormDialog
        open={deptModalOpen}
        onClose={() => setDeptModalOpen(false)}
        title={editingDept ? t.hr.org.editDepartment : t.hr.org.createDepartment}
        closeLabel={t.app.cancel}
      >
        <form onSubmit={handleSaveDept} className="space-y-3">
          {!editingDept ? (
            <Input
              value={deptCode}
              onChange={(e) => setDeptCode(e.target.value)}
              placeholder={t.hr.org.deptCode}
              required
            />
          ) : null}
          <Input
            value={deptNameLo}
            onChange={(e) => setDeptNameLo(e.target.value)}
            placeholder={t.roles.nameLo}
            required
          />
          <Input
            value={deptNameEn}
            onChange={(e) => setDeptNameEn(e.target.value)}
            placeholder={t.roles.nameEn}
            required
          />
          <Select value={deptParentId} onChange={(e) => setDeptParentId(e.target.value)}>
            <option value="">{t.hr.org.noParent}</option>
            {departments
              .filter((d) => d.id !== editingDept?.id)
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {d.code} · {locale === 'lo' ? d.nameLo : d.nameEn}
                </option>
              ))}
          </Select>
          <Select value={deptHeadId} onChange={(e) => setDeptHeadId(e.target.value)}>
            <option value="">{t.hr.org.noHead}</option>
            {empOptions.map((emp) => (
              <option key={emp.id} value={emp.id}>
                {emp.employeeCode} · {locale === 'lo' ? emp.fullNameLo : emp.fullNameEn}
              </option>
            ))}
          </Select>
          {editingDept ? (
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={clearPlaceholder}
                onChange={(e) => setClearPlaceholder(e.target.checked)}
                className="h-4 w-4 accent-[#0057B8]"
              />
              <span>{t.hr.org.placeholderFlag}</span>
            </label>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setDeptModalOpen(false)}>
              {t.app.cancel}
            </Button>
            <Button type="submit" variant="primary">
              {t.app.save}
            </Button>
          </div>
        </form>
      </FormDialog>

      {/* Position Modal */}
      <FormDialog
        open={posModalOpen}
        onClose={() => setPosModalOpen(false)}
        title={editingPos ? t.hr.org.editPosition : t.hr.org.createPosition}
        closeLabel={t.app.cancel}
      >
        <form onSubmit={handleSavePos} className="space-y-3">
          {!editingPos ? (
            <Input
              value={posCode}
              onChange={(e) => setPosCode(e.target.value)}
              placeholder={t.hr.org.posCode}
              required
            />
          ) : null}
          <Input
            value={posTitleLo}
            onChange={(e) => setPosTitleLo(e.target.value)}
            placeholder={t.hr.org.posTitleLo}
            required
          />
          <Input
            value={posTitleEn}
            onChange={(e) => setPosTitleEn(e.target.value)}
            placeholder={t.hr.org.posTitleEn}
            required
          />
          <Select value={posDeptId} onChange={(e) => setPosDeptId(e.target.value)}>
            <option value="">{t.app.allDepartments}</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.code} · {locale === 'lo' ? d.nameLo : d.nameEn}
              </option>
            ))}
          </Select>
          <Select value={posGradeId} onChange={(e) => setPosGradeId(e.target.value)}>
            <option value="">{t.hr.org.jobGrade}</option>
            {grades.map((g) => (
              <option key={g.id} value={g.id}>
                {g.code} · {locale === 'lo' ? g.nameLo : g.nameEn}
              </option>
            ))}
          </Select>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setPosModalOpen(false)}>
              {t.app.cancel}
            </Button>
            <Button type="submit" variant="primary">
              {t.app.save}
            </Button>
          </div>
        </form>
      </FormDialog>
    </AppShell>
  );
}
