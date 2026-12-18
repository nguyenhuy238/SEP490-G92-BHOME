import { useMemo } from 'react';
import { useSession } from '../../lib/SessionProvider';
import { queryPolicies } from '../../lib/queryPolicies';
import { useWorkspaceQuery } from './useWorkspaceQuery';
import {
  loadOperationalTasks,
  loadRepairTasks,
  operationalTaskPath,
  repairTaskPath,
  unifyStaffTasks,
} from './unifiedStaffTask';

// Revalidate on returning from details, including Owner changes made elsewhere.
const policy = { ...queryPolicies.tasks, staleTime: 0 };
export function useUnifiedStaffTasks(locationId: string, status: string) {
  const { session } = useSession();
  const actor = session?.userId ?? '';
  const enabled = !!locationId && !!actor && !!session?.roles.includes('Staff');
  const operational = useWorkspaceQuery(enabled ? operationalTaskPath(locationId, status) : null, {
    load: loadOperationalTasks,
    cache: policy,
    notifyError: false,
  });
  const repair = useWorkspaceQuery(enabled ? repairTaskPath(locationId, status) : null, {
    load: loadRepairTasks,
    cache: policy,
    notifyError: false,
  });
  const items = useMemo(
    () =>
      enabled
        ? unifyStaffTasks(operational.data ?? [], repair.data ?? [], locationId, actor, status)
        : [],
    [operational.data, repair.data, locationId, actor, status, enabled],
  );
  return { operational, repair, items, enabled };
}
