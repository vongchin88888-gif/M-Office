'use client';

import { useAppContext } from '@/components/app-context';
import { ModulePlaceholderPage } from '@/components/module-placeholder';

export default function SystemAdminHubPage() {
  const { t } = useAppContext();
  return (
    <ModulePlaceholderPage
      moduleCode="M15"
      subPages={[
        {
          href: '/admin/users',
          label: t.nav.users,
          requiredPermission: 'admin:users:view',
        },
        {
          href: '/admin/roles',
          label: t.nav.roles,
          requiredPermission: 'admin:roles:view',
        },
        {
          href: '/admin/permissions',
          label: t.nav.permissions,
          requiredPermission: 'admin:roles:view',
        },
        {
          href: '/admin/operations',
          label: t.nav.operations,
          requiredPermission: 'admin:users:view',
        },
        {
          href: '/admin/framework',
          label: t.shell.frameworkLink,
          requiredPermission: 'admin:users:view',
        },
      ]}
    />
  );
}
