'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ModuleCode } from '@moffice/types';
import { useAppContext } from '@/components/app-context';
import { platformUiApi } from '@/lib/api';

export function useWidgetPreferences(moduleCode: ModuleCode) {
  const { user } = useAppContext();
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ['widget-preferences', moduleCode],
    queryFn: () => platformUiApi.getWidgetPreferences(moduleCode),
    enabled: Boolean(user),
  });

  const mutation = useMutation({
    mutationFn: (payload: {
      hiddenWidgetIds: string[];
      widgetOrder: string[];
      compactDensity: boolean;
    }) => platformUiApi.saveWidgetPreferences(moduleCode, payload),
    onSuccess: (res) => {
      queryClient.setQueryData(['widget-preferences', moduleCode], res);
    },
  });

  const hiddenWidgetIds = React.useMemo(() => query.data?.data.hiddenWidgetIds ?? [], [query.data]);
  const compactDensity = query.data?.data.compactDensity ?? false;
  const widgetOrder = React.useMemo(() => query.data?.data.widgetOrder ?? [], [query.data]);

  const isWidgetVisible = React.useCallback(
    (widgetId: string) => !hiddenWidgetIds.includes(widgetId),
    [hiddenWidgetIds],
  );

  const savePreferences = React.useCallback(
    async (next: { hiddenWidgetIds: string[]; compactDensity: boolean }) => {
      await mutation.mutateAsync({
        hiddenWidgetIds: next.hiddenWidgetIds,
        widgetOrder,
        compactDensity: next.compactDensity,
      });
    },
    [mutation, widgetOrder],
  );

  return {
    hiddenWidgetIds,
    compactDensity,
    isWidgetVisible,
    savePreferences,
    isSaving: mutation.isPending,
  };
}
