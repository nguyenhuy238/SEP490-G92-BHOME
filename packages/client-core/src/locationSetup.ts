import type {
  AssetInventory,
  LocalAssetItem,
  LocationConfiguration,
  LocalAssetTemplate,
  RoomConfiguration,
  SetupDocument,
} from './propertySetup';
import type { Policy } from './invoices';
import type { RoomTemplateData, SharedResource } from './sharedConfiguration';

export interface LocationSetupInformation {
  name: string;
  address: string;
  code: string;
  floors: number;
  contactPhone: string;
  contactEmail: string;
  description: string;
}
export interface SetupAssetRequirement {
  name: string;
  category: string;
  trackingMode: 'Serialized' | 'BulkQuantity';
  quantity: number;
  unit?: string | null;
  referencePrice?: string | number | null;
}
export interface SetupCommonAssetRequirement extends SetupAssetRequirement {
  id: string;
  commonArea: string;
}
export interface CommonAssetRequirementsData {
  items: SetupCommonAssetRequirement[];
}
export interface SetupRoomDefaults {
  key: string;
  name: string;
  description: string;
  capacity: number;
  area: number;
  referenceRent: number | string | null;
  amenities: string[];
  assets: SetupAssetRequirement[];
  sourceId: string | null;
  sourceVersion: number | null;
  sourceKind: string | null;
}
export interface SetupRoom {
  key: string;
  roomNumber: string;
  floor: string;
  roomTypeKey: string;
  rent: number | string;
}
export interface SetupFee {
  roomKey: string | null;
  category: 0 | 1 | 2 | 3;
  chargeCode: string;
  name: string;
  method: 0 | 1 | 2;
  minimumChargeAge?: number | null;
  rate: number | string;
  effectiveFrom: string;
  effectiveTo: string | null;
}
export interface SetupPolicy {
  title: string;
  content: string;
  effectiveFrom?: string;
}
export interface SetupSourceReference {
  id: string;
  version: number;
  kind:
    | SharedResource
    | 'RoomDefaults'
    | 'AssetTemplate'
    | 'BillingPolicy'
    | 'OperatingPolicy'
    | 'CommonAssetRequirements';
}
export interface LocationSetupInput {
  location: LocationSetupInformation;
  roomTypes: SetupRoomDefaults[];
  rooms: SetupRoom[];
  fees: SetupFee[];
  policy: SetupPolicy | null;
  activate: boolean;
  rentEffectiveFrom: string;
  sourceLocationId: string | null;
  sourceState: string | null;
  sourceReferences?: SetupSourceReference[];
  commonAssets?: SetupCommonAssetRequirement[];
}
export interface LocalRoomDefaultsData {
  name: string;
  edition?: number;
  description?: string;
  defaults: RoomTemplateData;
  assetTemplateId?: string | null;
  sourceId?: string;
  sourceVersion?: number;
  copiedFromId?: string;
  copiedFromVersion?: number;
  sourceLocationId?: string;
}
export interface SetupSourceFee {
  id: string;
  locationId: string;
  roomId: string | null;
  category: number | string;
  chargeCode: string;
  name: string;
  method: number | string;
  minimumChargeAge?: number | null;
  rate: number | string;
  effectiveFrom: string;
  effectiveTo: string | null;
  version: number;
}
export interface LocationSetupSource {
  roomTypes: SetupDocument<LocalRoomDefaultsData>[];
  assetTemplates: SetupDocument<LocalAssetTemplate>[];
  fees: SetupSourceFee[];
  policies: SetupDocument<SetupPolicy>[];
  sourceState: string;
  commonAssets?: SetupDocument<CommonAssetRequirementsData> | null;
}
export interface LocationSetupResult {
  location: LocationConfiguration;
  createdReferences: string[];
}
export interface LocalRoomDefaultsWrite {
  name: string;
  description: string;
  defaults: RoomTemplateData;
  assetTemplateId: string | null;
  expectedVersion: number;
  reason: string;
  status?: 'Recorded' | 'Archived';
}
export interface RoomProvenanceData {
  roomId: string;
  roomDefaultsId: string | null;
  roomDefaultsVersion: number | null;
  name: string;
  area: number | string | null;
  amenities: string[];
  defaultCapacity: number;
  referenceRent: number | string | null;
}
export interface ConfiguredRoomInput {
  roomNumber: string;
  floor: string | null;
  roomDefaultsId: string;
  expectedVersion: number;
  rent: number | string;
}
export interface ConfiguredRoomsInput {
  rooms: ConfiguredRoomInput[];
  effectiveFrom: string;
}
export type LocationMetadata = Omit<LocationSetupInformation, 'name' | 'address'> & {
  setupStatus: string;
};

export interface RoomConfigurationView {
  room: RoomConfiguration;
  provenance: SetupDocument<RoomProvenanceData> | null;
  inventory: AssetInventory;
  canEdit: boolean;
  lockReason: string | null;
  rent: (Policy & { firstUsedAt?: string | null }) | null;
  scheduledRent: (Policy & { firstUsedAt?: string | null }) | null;
}

export interface RoomConfigurationWrite {
  roomNumber: string;
  floor: string | null;
  capacity: number;
  status: number;
  expectedVersion: number;
  roomDefaultsId?: string;
  expectedDefaultsVersion?: number;
  expectedProvenanceVersion: number;
  area?: number;
  amenities?: string[];
  rent?: {
    rate: string;
    effectiveFrom: string;
    expectedPolicyId?: string;
    expectedPolicyVersion?: number;
  };
  assets?: { items: LocalAssetItem[]; expectedAssignmentVersion: number };
  reason: string;
}

export interface RoomDefaultsAssetRequirementsResult {
  defaults: SetupDocument<LocalRoomDefaultsData>;
  template: SetupDocument<LocalAssetTemplate> | null;
  rooms: { roomId: string; status: string }[];
}

export function locationSetupClient(request: <T>(path: string, init?: RequestInit) => Promise<T>) {
  const route = (location: string, suffix: string) =>
    `/api/v1/locations/${encodeURIComponent(location)}/${suffix}`;
  const write = <T>(path: string, input: unknown, method = 'POST', key?: string) =>
    request<T>(path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
      body: JSON.stringify(input),
    });
  return {
    source: (id: string, signal?: AbortSignal) =>
      request<LocationSetupSource>(`/api/v1/location-setup/source/${encodeURIComponent(id)}`, {
        signal,
      }),
    complete: (input: LocationSetupInput, key: string) =>
      write<LocationSetupResult>('/api/v1/location-setup', input, 'POST', key),
    localRoomDefaults: (location: string, signal?: AbortSignal) =>
      request<SetupDocument<LocalRoomDefaultsData>[]>(route(location, 'room-defaults'), { signal }),
    commonAssetRequirements: (location: string, signal?: AbortSignal) =>
      request<SetupDocument<CommonAssetRequirementsData> | null>(
        route(location, 'common-asset-requirements'),
        { signal },
      ),
    saveCommonAssetRequirements: (
      location: string,
      input: CommonAssetRequirementsData & { expectedVersion: number },
    ) =>
      write<SetupDocument<CommonAssetRequirementsData>>(
        route(location, 'common-asset-requirements'),
        input,
        'PUT',
      ),
    saveLocalRoomDefaults: (location: string, id: string | null, input: LocalRoomDefaultsWrite) =>
      write<SetupDocument<LocalRoomDefaultsData>>(
        route(location, `room-defaults${id ? '/' + encodeURIComponent(id) : ''}`),
        input,
        id ? 'PUT' : 'POST',
      ),
    localRoomDefaultsHistory: (location: string, id: string, signal?: AbortSignal) =>
      request<SetupDocument<LocalRoomDefaultsData>[]>(
        route(location, `room-defaults/${encodeURIComponent(id)}/history`),
        { signal },
      ),
    roomProvenance: (location: string, signal?: AbortSignal) =>
      request<SetupDocument<RoomProvenanceData>[]>(route(location, 'room-provenance'), { signal }),
    roomConfiguration: (location: string, roomId: string, signal?: AbortSignal) =>
      request<RoomConfigurationView>(
        route(location, `rooms/${encodeURIComponent(roomId)}/configuration`),
        { signal },
      ),
    saveRoomConfiguration: (location: string, roomId: string, input: RoomConfigurationWrite) =>
      write<RoomConfigurationView>(
        route(location, `rooms/${encodeURIComponent(roomId)}/configuration`),
        input,
        'PUT',
      ),
    saveRoomDefaultsAssetRequirements: (
      location: string,
      id: string,
      input: {
        expectedVersion: number;
        items: LocalAssetItem[];
        applyToExistingRooms: boolean;
        reason: string;
      },
    ) =>
      write<RoomDefaultsAssetRequirementsResult>(
        route(location, `room-defaults/${encodeURIComponent(id)}/asset-requirements`),
        input,
      ),
    createConfiguredRooms: (location: string, input: ConfiguredRoomsInput, key: string) =>
      write<{ rooms: RoomConfiguration[] }>(
        route(location, 'configured-rooms'),
        input,
        'POST',
        key,
      ),
    metadata: (location: string, signal?: AbortSignal) =>
      request<SetupDocument<LocationMetadata> | null>(route(location, 'setup-metadata'), {
        signal,
      }),
    saveMetadata: (
      location: string,
      input: Omit<LocationMetadata, 'setupStatus'> & { expectedVersion: number },
    ) => write<SetupDocument<LocationMetadata>>(route(location, 'setup-metadata'), input, 'PUT'),
  };
}
