import { useCallback } from 'react';
import { useSession } from '../../lib/SessionProvider';
import { useWorkspaceQuery } from '../workspace/useWorkspaceQuery';
import {
  attentionSources,
  attentionPageSize,
  type AttentionPage,
  loadOwnerPage,
} from '../../services/ownerAttention';
import { ownerQueuePolicy } from './ownerQueryPolicy';

function useSource(index: number, page: number, locationId: string) {
  const { api, session } = useSession();
  return useWorkspaceQuery<AttentionPage>(
    api && session?.roles.includes('Owner')
      ? `/api/v1${attentionSources[index].path}&page=${page}&pageSize=${attentionPageSize}${locationId ? '&locationId=' + encodeURIComponent(locationId) : ''}`
      : null,
    { cache: ownerQueuePolicy, load: loadOwnerPage },
  );
}

export function useOwnerAttention(page = 1, locationId = '') {
  const a = useSource(0, page, locationId);
  const b = useSource(1, page, locationId);
  const c = useSource(2, page, locationId);
  const d = useSource(3, page, locationId);
  const e = useSource(4, page, locationId);
  const f = useSource(5, page, locationId);
  const g = useSource(6, page, locationId);
  const h = useSource(7, page, locationId);
  const i = useSource(8, page, locationId);
  const j = useSource(9, page, locationId);
  const k = useSource(10, page, locationId);
  const l = useSource(11, page, locationId);
  const { reload: ra } = a,
    { reload: rb } = b,
    { reload: rc } = c,
    { reload: rd } = d,
    { reload: re } = e,
    { reload: rf } = f,
    { reload: rg } = g,
    { reload: rh } = h,
    { reload: ri } = i,
    { reload: rj } = j,
    { reload: rk } = k,
    { reload: rl } = l;
  const reload = useCallback(() => {
    ra();
    rb();
    rc();
    rd();
    re();
    rf();
    rg();
    rh();
    ri();
    rj();
    rk();
    rl();
  }, [ra, rb, rc, rd, re, rf, rg, rh, ri, rj, rk, rl]);
  const queries = [a, b, c, d, e, f, g, h, i, j, k, l];
  const totalKnown = queries.reduce((total, query) => total + (query.data?.totalCount ?? 0), 0);
  return {
    buckets: queries.map((query, index) => ({ query, source: attentionSources[index] })),
    items: queries
      .flatMap((query, index) =>
        (query.error ? [] : (query.data?.items ?? [])).map((item) => ({
          item,
          source: attentionSources[index],
        })),
      )
      .sort(
        (left, right) =>
          Number(right.source.category === 'emergency') -
            Number(left.source.category === 'emergency') ||
          Number(!!right.item.isOverdue) - Number(!!left.item.isOverdue) ||
          (left.item.dueAt || left.item.targetCompletionAt || '9999').localeCompare(
            right.item.dueAt || right.item.targetCompletionAt || '9999',
          ),
      ),
    totalKnown,
    complete: queries.every((query) => !!query.data && !query.error),
    emergencyCount:
      a.data && b.data && !a.error && !b.error ? a.data.totalCount + b.data.totalCount : null,
    loading: queries.some((query) => query.loading),
    fetching: queries.some((query) => query.fetching),
    error: queries.some((query) => !!query.error),
    hasMore: queries.some((query) => (query.data?.totalCount ?? 0) > page * attentionPageSize),
    reload,
  };
}
