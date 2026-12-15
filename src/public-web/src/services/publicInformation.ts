import { createApiClient } from '../../../../packages/client-core/src/api';
import { getApiBaseUrl } from '../../../../packages/client-core/src/config';

export interface PublicPhoto {
  index: number;
  contentType: string;
  length: number;
  url: string;
}
export interface PublicLocation {
  locationId: string;
  name: string;
  address: string;
  summary: string;
  amenities: string[];
  contactPhone: string | null;
  contactEmail: string | null;
  photos: PublicPhoto[];
  published: boolean;
  publishedAt: string | null;
  availableRoomCount?: number;
  minPrice?: number | null;
  maxPrice?: number | null;
}
export interface PublicRoom {
  roomId: string;
  locationId: string;
  roomNumber: string;
  floor: string | null;
  capacity: number;
  description: string;
  amenities: string[];
  indicativePrice: number | null;
  vacancy: string;
  photos: PublicPhoto[];
  published: boolean;
  publishedAt: string | null;
  roomType?: string | null;
  areaM2?: number | null;
  locationName?: string | null;
  locationAddress?: string | null;
}
export interface PublicRoomPage {
  items: PublicRoom[];
  total: number;
  page: number;
  pageSize: number;
}
const baseUrl = import.meta.env.DEV ? '' : getApiBaseUrl(import.meta.env.VITE_API_BASE_URL, false);
const request = createApiClient(baseUrl);
export const publicInformation = {
  locations: (signal?: AbortSignal) =>
    request<PublicLocation[]>('/api/v1/public/locations', { signal }),
  location: (id: string, signal?: AbortSignal) =>
    request<PublicLocation>(`/api/v1/public/locations/${encodeURIComponent(id)}`, { signal }),
  rooms: (id: string, signal?: AbortSignal) =>
    request<PublicRoom[]>(`/api/v1/public/locations/${encodeURIComponent(id)}/rooms`, { signal }),
  room: (id: string, signal?: AbortSignal) =>
    request<PublicRoom>(`/api/v1/public/rooms/${encodeURIComponent(id)}`, { signal }),
  searchRooms: (params: URLSearchParams, signal?: AbortSignal) =>
    request<PublicRoomPage>(`/api/v1/public/rooms?${params.toString()}`, { signal }),
};
// Only the backend's anonymous photo routes may be used, never private object keys.
export function publicPhotoUrl(
  photo: PublicPhoto,
  variant?: 'thumbnail' | 'preview',
): string | undefined {
  if (!/^\/api\/v1\/public\/(locations|rooms)\/[0-9a-f-]+\/photos\/\d+$/i.test(photo.url))
    return undefined;
  return baseUrl + photo.url + (variant ? `?variant=${variant}` : '');
}
