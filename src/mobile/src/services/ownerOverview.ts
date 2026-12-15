import { MobileApiError, type MobileApi } from '../lib/api';

export interface OwnerOverview {
  locations: number;
  rooms: number;
  occupiedRooms: number;
  operationalOccupancyRate: number;
}

// Counts come from server-scoped, paginated queries, never from a truncated item list.
export async function loadOwnerOverview(
  api: MobileApi,
  signal: AbortSignal,
  locationId = '',
): Promise<OwnerOverview> {
  const scope = locationId ? '&locationId=' + encodeURIComponent(locationId) : '';
  const paths = [
    '/api/v1/locations?page=1&pageSize=1',
    '/api/v1/rooms?page=1&pageSize=1' + scope,
    '/api/v1/rooms?page=1&pageSize=1&roomStatus=2' + scope,
  ];
  const counts = await Promise.all(
    paths.map(async (path, index) => {
      if (locationId && index === 0) {
        const detailPath = '/api/v1/locations/' + encodeURIComponent(locationId);
        const location = await api.request<{ id: string }>(detailPath, { signal });
        if (location?.id !== locationId)
          throw new MobileApiError(502, 'invalid_response', detailPath);
        return 1;
      }
      const page = await api.request<{ items: unknown[]; totalCount: number }>(path, { signal });
      if (
        !page ||
        !Array.isArray(page.items) ||
        !Number.isSafeInteger(page.totalCount) ||
        page.totalCount < page.items.length
      )
        throw new MobileApiError(502, 'invalid_response', path);
      return page.totalCount;
    }),
  );
  return {
    locations: counts[0]!,
    rooms: counts[1]!,
    occupiedRooms: counts[2]!,
    operationalOccupancyRate: counts[1] ? (counts[2]! / counts[1]!) * 100 : 0,
  };
}
