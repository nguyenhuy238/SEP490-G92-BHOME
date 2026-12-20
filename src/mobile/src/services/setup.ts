import type { MobileApi, Named } from '../lib/api';
import { businessToday } from '../../../../packages/client-core/src/contracts';

type SetupApi = Pick<MobileApi, 'request' | 'json'>;

export type SetupEmployment = { startDate: string; endDate: string | null; status: string };
export type SetupAssignment = { startDate: string; endDate: string };

export function assignmentDateBefore(value: string): string {
  const date = new Date(value + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

export function setupAssignmentDefaults(
  employments: SetupEmployment[],
  assignments: SetupAssignment[],
  today = businessToday(),
) {
  const eligible = employments
    .filter((e) => e.status.toLowerCase() === 'active' && (!e.endDate || e.endDate > today))
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
  for (const period of eligible) {
    let start = period.startDate > today ? period.startDate : today;
    const sorted = [...assignments].sort((a, b) => a.startDate.localeCompare(b.startDate));
    for (const a of sorted) {
      if (a.startDate <= start && start <= a.endDate) {
        if (a.endDate === '9999-12-31') {
          start = '9999-12-31';
          break;
        }
        const date = new Date(a.endDate + 'T00:00:00Z');
        date.setUTCDate(date.getUTCDate() + 1);
        start = date.toISOString().slice(0, 10);
      }
    }
    if (start === '9999-12-31' || (period.endDate && start >= period.endDate)) continue;
    const next = assignments
      .filter((a) => a.startDate > start)
      .sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
    const employmentEnd = period.endDate ? assignmentDateBefore(period.endDate) : '';
    const nextEnd = next ? assignmentDateBefore(next.startDate) : '';
    const end =
      employmentEnd && nextEnd
        ? employmentEnd < nextEnd
          ? employmentEnd
          : nextEnd
        : employmentEnd || nextEnd;
    if (!end || (end >= start && validSetupAssignment(employments, assignments, start, end)))
      return { start, end };
  }
  return { start: '', end: '' };
}

export function validSetupAssignment(
  employments: SetupEmployment[],
  assignments: SetupAssignment[],
  start: string,
  end: string,
) {
  if (!start || !end || start > end || end === '9999-12-31') return false;
  const intersecting = employments.filter(
    (e) => e.startDate <= end && (!e.endDate || e.endDate >= start),
  );
  return (
    intersecting.length === 1 &&
    intersecting[0]!.status.toLowerCase() === 'active' &&
    intersecting[0]!.startDate <= start &&
    (!intersecting[0]!.endDate || end < intersecting[0]!.endDate!) &&
    !assignments.some((a) => a.startDate <= end && start <= a.endDate)
  );
}

export async function loadSetup(api: SetupApi, signal?: AbortSignal) {
  const [locations, staff] = await Promise.allSettled([
    api.request<Named[]>('/api/v1/capture/locations', { signal }),
    api.request<Named[]>('/api/v1/capture/staff', { signal }),
  ]);
  return {
    locations: locations.status === 'fulfilled' ? locations.value : [],
    staff: staff.status === 'fulfilled' ? staff.value : [],
    error:
      locations.status === 'rejected'
        ? locations.reason
        : staff.status === 'rejected'
          ? staff.reason
          : undefined,
  };
}

export const setupWritePath = (resource: string) =>
  resource === 'assignments'
    ? '/api/v1/staff-location-assignments'
    : resource === 'locations' || resource === 'rooms'
      ? `/api/v1/${resource}`
      : `/api/v1/capture/${resource}`;

export function roomSetupInput(locationId: string, roomNumber: string, capacity: string) {
  const count = Number(capacity);
  if (!locationId || !roomNumber.trim() || !Number.isInteger(count) || count < 1 || count > 32767)
    throw new Error('Nhập cơ sở, số phòng và sức chứa nguyên từ 1 đến 32767.');
  return { locationId, roomNumber: roomNumber.trim(), capacity: count };
}
