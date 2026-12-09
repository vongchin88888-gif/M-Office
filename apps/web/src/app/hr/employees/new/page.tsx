'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle, SkeletonLoader } from '@moffice/ui';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';
import { EmployeeForm } from '@/components/hr/employee-form';
import { hrApi } from '@/lib/api';

export default function NewEmployeePage() {
  const router = useRouter();
  const { t, hasPermission } = useAppContext();

  const deptsQuery = useQuery({
    queryKey: ['hr-departments'],
    queryFn: () => hrApi.departments(),
    enabled: hasPermission('hr:employee:create'),
  });
  const posQuery = useQuery({
    queryKey: ['hr-positions'],
    queryFn: () => hrApi.positions(),
    enabled: hasPermission('hr:employee:create'),
  });
  const mgrsQuery = useQuery({
    queryKey: ['hr-employees-picker'],
    queryFn: () => hrApi.employeesPicker(),
    enabled: hasPermission('hr:employee:create'),
  });

  const isLoading = deptsQuery.isLoading || posQuery.isLoading || mgrsQuery.isLoading;

  return (
    <AppShell requiredPermission="hr:employee:create">
      <div className="mx-auto max-w-4xl space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>{t.hr.addEmployee}</CardTitle>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <SkeletonLoader variant="card" rows={6} />
            ) : (
              <EmployeeForm
                mode="create"
                departments={deptsQuery.data?.data ?? []}
                positions={posQuery.data?.data ?? []}
                managers={mgrsQuery.data?.data ?? []}
                onSuccess={(saved) => router.push(`/hr/employees/${saved.id}`)}
                onCancel={() => router.push('/hr')}
              />
            )}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
