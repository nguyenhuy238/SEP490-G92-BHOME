import React, { useRef, useState } from 'react';
import { Image, Platform } from 'react-native';
import { Checkbox, Text, TextInput } from 'react-native-paper';
import { Action, Box, Heading, Pill, ui } from '../components/WorkspaceKit';
import { ChoiceField, Input } from '../components/WorkflowControls';
import { QueryState } from '../components/WorkspaceQueryState';
import { CameraCapture } from '../components/CameraCapture';
import { useWorkspaceQuery } from '../features/workspace/useWorkspaceQuery';
import { useWorkspace } from '../features/workspace/WorkspaceProvider';
import { useSession } from '../lib/SessionProvider';
import { errorMessage, type Named } from '../lib/api';
import { randomUUID } from '../lib/randomUUID';
import { queryPolicies } from '../lib/queryPolicies';
import { usePrivatePhoto } from '../lib/usePrivatePhoto';
import type { HandoverInventory } from '../../../../packages/client-core/src/contracts';
import { guid } from '../../../../packages/client-core/src/contracts';
import {
  propertySetupClient,
  type RoomInventoryReview,
  type RoomInventoryReviewRow,
  type RoomInventoryReviewItem,
  type CommonAssetInventoryReview,
} from '../../../../packages/client-core/src/propertySetup';

export function roomNeedsAttestation(room: RoomInventoryReviewRow) {
  return (
    !room.noAssetsConfirmed &&
    room.ownerInventoryConfirmed !== true &&
    !(room.ownerInventoryConfirmed == null && ['Matched', 'Checked'].includes(room.state))
  );
}
export function roomEligible(room: RoomInventoryReviewRow) {
  return (
    roomNeedsAttestation(room) && !room.blockedReason && !!room.desiredId && room.items.length > 0
  );
}
export function initialInventoryCost(item: RoomInventoryReviewItem) {
  const value = String(item.acquisitionUnitCost ?? item.referenceUnitCost ?? '');
  if (!/^\d+(?:\.0+)?$/.test(value)) return '';
  const normalized = value.split('.')[0]!.replace(/^0+(?=\d)/, '');
  return validInventoryCost(normalized) ? normalized : '';
}
export function validInventoryCost(value: string) {
  return value === '' || /^\d{1,14}$/.test(value);
}
export function emptyRoomEligible(room: RoomInventoryReviewRow) {
  return (
    !room.noAssetsConfirmed &&
    room.items.length === 0 &&
    room.unlinkedAssetCount === 0 &&
    room.state !== 'NeedsReview' &&
    (!room.blockedReason || room.blockedReason === 'no_asset_requirements')
  );
}
type Draft = {
  key: string;
  itemId: string;
  name: string;
  quantity: number;
  checked: boolean;
  evidenceIds: string[];
  cost: string;
  blocked: boolean;
};
type Review = {
  requestId: string;
  rooms: RoomInventoryReviewRow[];
  common: CommonAssetInventoryReview | null;
  bulk: boolean;
  drafts: Draft[];
  attested: boolean;
};
const draft = (
  item: RoomInventoryReviewItem,
  roomId: string,
  bulk: boolean,
  blocked = false,
): Draft => ({
  key: roomId + ':' + item.id,
  itemId: item.id,
  name: item.name,
  quantity: item.quantity,
  checked: bulk ? !blocked : item.checked,
  evidenceIds: item.evidence.map((photo) => photo.id),
  cost: initialInventoryCost(item),
  blocked,
});
export function roomConfirmation(review: Review) {
  return {
    requestId: review.requestId,
    confirmed: true as const,
    rooms: review.rooms.map((room) => ({
      roomId: room.roomId,
      desiredId: room.desiredId,
      desiredVersion: room.desiredVersion,
      stateToken: room.stateToken,
      items: review.drafts
        .filter((item) => item.key.startsWith(room.roomId + ':'))
        .map((item) => ({
          itemId: item.itemId,
          checked: review.bulk ? review.attested : item.checked,
          evidenceIds: review.bulk || !item.checked ? [] : item.evidenceIds,
          unitCost:
            (review.bulk ? review.attested : item.checked) && item.cost !== '' ? item.cost : null,
        })),
    })),
  };
}
export function OwnerInitialInventoryScreen({
  initialLocationId = '',
}: {
  initialLocationId?: string;
}) {
  const { session } = useSession();
  const { role, preview } = useWorkspace();
  const owner = role === 'Owner' && !preview && !!session?.roles.includes('Owner');
  const [location, setLocation] = useState(initialLocationId);
  const locations = useWorkspaceQuery<Named[]>(owner ? '/api/v1/capture/locations' : null, {
    cache: queryPolicies.rooms,
  });
  let validLocation = '';
  try {
    if (location) validLocation = guid(location);
  } catch {
    // Reject malformed route references before constructing the private inventory path.
  }
  if (!owner) return null;
  return (
    <>
      <Heading title="Kiểm kê ban đầu" detail="Xác nhận tài sản theo thiết lập của cơ sở" />
      <QueryState {...locations} />
      <ChoiceField
        label="Cơ sở"
        value={location}
        options={Array.isArray(locations.data) ? locations.data : []}
        onChange={setLocation}
      />
      {!!location && !validLocation && (
        <Text style={ui.red}>Mã cơ sở không hợp lệ. Chọn lại cơ sở.</Text>
      )}
      {!!validLocation && (
        <InventoryLocation key={session?.userId + ':' + validLocation} location={validLocation} />
      )}
    </>
  );
}
function InventoryLocation({ location }: { location: string }) {
  const { api, session } = useSession();
  const allowed = !!session?.roles.includes('Owner');
  const root = '/api/v1/locations/' + encodeURIComponent(location);
  const rooms = useWorkspaceQuery<RoomInventoryReview>(root + '/room-inventory-review', {
    cache: queryPolicies.rooms,
  });
  const common = useWorkspaceQuery<CommonAssetInventoryReview>(
    root + '/common-asset-inventory-review',
    { cache: queryPolicies.rooms },
  );
  const [tab, setTab] = useState('room');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [review, setReview] = useState<Review | null>(null);
  const [emptyRoom, setEmptyRoom] = useState<RoomInventoryReviewRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const lock = useRef(false);
  const available =
    rooms.error || rooms.fetching ? [] : (rooms.data?.rooms.filter(roomEligible) ?? []);
  const chosen = available.filter((room) => selected.includes(room.roomId));
  function openRoom(rows: RoomInventoryReviewRow[], bulk: boolean) {
    if (
      !allowed ||
      lock.current ||
      rooms.fetching ||
      rooms.error ||
      !rows.length ||
      rows.some((room) => !roomEligible(room))
    )
      return;
    setReview({
      requestId: randomUUID(),
      rooms: rows,
      common: null,
      bulk,
      drafts: rows.flatMap((room) => room.items.map((item) => draft(item, room.roomId, bulk))),
      attested: false,
    });
    setError('');
  }
  function openCommon(bulk: boolean) {
    if (!allowed || lock.current || !common.data?.requirementsId || common.error || common.fetching)
      return;
    setReview({
      requestId: randomUUID(),
      rooms: [],
      common: common.data,
      bulk,
      drafts: common.data.items.map((item) => draft(item, 'common', bulk, !!item.blockedReason)),
      attested: false,
    });
    setError('');
  }
  function update(key: string, patch: Partial<Draft>) {
    setReview((previous) =>
      previous
        ? {
            ...previous,
            requestId: randomUUID(),
            attested: false,
            drafts: previous.drafts.map((item) =>
              item.key === key ? { ...item, ...patch } : item,
            ),
          }
        : previous,
    );
  }
  const stale =
    !!review &&
    (review.common
      ? common.data?.stateToken !== review.common.stateToken ||
        common.data?.requirementsId !== review.common.requirementsId ||
        common.data?.requirementsVersion !== review.common.requirementsVersion
      : review.rooms.some((room) => {
          const current = rooms.data?.rooms.find((item) => item.roomId === room.roomId);
          return (
            !current ||
            current.stateToken !== room.stateToken ||
            current.desiredId !== room.desiredId ||
            current.desiredVersion !== room.desiredVersion ||
            !roomEligible(current)
          );
        }));
  const canSave =
    allowed &&
    !!review &&
    review.attested &&
    !stale &&
    !busy &&
    !(review.common ? common.error || common.fetching : rooms.error || rooms.fetching) &&
    review.drafts.every(
      (item) =>
        item.evidenceIds.length <= 5 &&
        new Set(item.evidenceIds).size === item.evidenceIds.length &&
        (!item.checked || (!item.blocked && validInventoryCost(item.cost))),
    );
  async function save() {
    if (!api || !review || !canSave || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const client = propertySetupClient((path, init) => api.request(path, init));
      if (review.common?.requirementsId) {
        await client.confirmCommonAssetInventory(location, {
          requestId: review.requestId,
          requirementsId: review.common.requirementsId,
          requirementsVersion: review.common.requirementsVersion,
          stateToken: review.common.stateToken,
          confirmed: true,
          items: review.drafts.map((item) => ({
            itemId: item.itemId,
            checked: item.checked,
            evidenceIds: item.checked ? item.evidenceIds : [],
            unitCost: item.checked && item.cost !== '' ? item.cost : null,
          })),
        });
      } else await client.confirmRoomInventory(location, roomConfirmation(review));
      setReview(null);
      setSelected([]);
      setNotice('Đã lưu xác nhận kiểm kê.');
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      rooms.reload();
      common.reload();
      lock.current = false;
      setBusy(false);
    }
  }
  async function upload(item: Draft, bytes: Uint8Array<ArrayBuffer>) {
    if (
      !allowed ||
      !api ||
      !review ||
      stale ||
      review.bulk ||
      lock.current ||
      !item.checked ||
      item.blocked ||
      (review.common ? common.fetching || common.error : rooms.fetching || rooms.error) ||
      item.evidenceIds.length >= 5 ||
      bytes.byteLength === 0 ||
      bytes.byteLength > 5 * 1024 * 1024
    )
      return false;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await api.request<{ evidenceId: string }>(root + '/setup-evidence', {
        method: 'POST',
        headers: { 'Content-Type': 'image/jpeg' },
        body: bytes,
      });
      if (!result.evidenceId || item.evidenceIds.includes(result.evidenceId)) return false;
      update(item.key, { evidenceIds: [...item.evidenceIds, result.evidenceId] });
      return true;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  if (emptyRoom)
    return (
      <EmptyRoomConfirmation
        location={location}
        room={rooms.data?.rooms.find((room) => room.roomId === emptyRoom.roomId) ?? emptyRoom}
        stale={
          !!rooms.error ||
          rooms.fetching ||
          !rooms.data?.rooms.some(
            (room) =>
              room.roomId === emptyRoom.roomId &&
              room.stateToken === emptyRoom.stateToken &&
              emptyRoomEligible(room),
          )
        }
        onClose={() => setEmptyRoom(null)}
        onSaved={() => {
          setEmptyRoom(null);
          rooms.reload();
          setNotice('Đã xác nhận phòng không có tài sản.');
        }}
      />
    );
  if (review)
    return (
      <>
        <Heading
          title={
            review.common ? 'Xác nhận tài sản chung' : 'Xác nhận ' + review.rooms.length + ' phòng'
          }
        />
        {!!error && (
          <Text accessibilityRole="alert" style={ui.red}>
            {error}
          </Text>
        )}
        {stale && <Text style={ui.red}>Dữ liệu đã thay đổi. Quay lại và mở xác nhận mới.</Text>}
        {review.drafts.map((item) => (
          <Box key={item.key}>
            <Text>
              {item.name} · Số lượng thiết lập: {item.quantity}
            </Text>
            {item.blocked && <Text style={ui.red}>Cần đối chiếu trước khi xác nhận.</Text>}
            {!review.bulk && (
              <Checkbox.Item
                mode="android"
                label="Đã kiểm tra đủ tài sản"
                status={item.checked ? 'checked' : 'unchecked'}
                disabled={busy || stale || item.blocked}
                onPress={() => update(item.key, { checked: !item.checked })}
              />
            )}
            {(item.checked || review.bulk) && (
              <Input
                label="Đơn giá mua (VND, tùy chọn)"
                value={item.cost}
                onChange={(cost) => update(item.key, { cost })}
                money
                disabled={busy || stale || item.blocked}
              />
            )}
            {!review.bulk && item.checked && (
              <>
                <Text>{item.evidenceIds.length}/5 ảnh minh chứng</Text>
                {item.evidenceIds.map((id, index) => (
                  <InventoryEvidence key={id} location={location} id={id} index={index} />
                ))}
                <CameraCapture
                  label="Thêm ảnh minh chứng"
                  disabled={busy || stale || item.evidenceIds.length >= 5}
                  reviewBeforeSubmit
                  onCapture={(bytes) => upload(item, bytes)}
                />
              </>
            )}
          </Box>
        ))}
        <Checkbox.Item
          mode="android"
          label="Tôi đã kiểm tra thực tế và xác nhận các tài sản đã chọn"
          status={review.attested ? 'checked' : 'unchecked'}
          disabled={busy || stale}
          onPress={() => setReview({ ...review, attested: !review.attested })}
        />
        <Action disabled={!canSave} onPress={() => void save()}>
          Lưu xác nhận kiểm kê
        </Action>
        <Action
          secondary
          disabled={busy}
          onPress={() => {
            setReview(null);
            setError('');
            rooms.reload();
            common.reload();
          }}
        >
          Quay lại
        </Action>
      </>
    );
  return (
    <>
      <ChoiceField
        label="Phạm vi kiểm kê"
        value={tab}
        options={[
          { id: 'room', label: 'Phòng' },
          { id: 'common', label: 'Khu vực chung' },
        ]}
        onChange={setTab}
      />
      {!!notice && <Text style={ui.green}>{notice}</Text>}
      {tab === 'room' ? (
        <>
          <QueryState {...rooms} />
          <TextInput mode="outlined" label="Tìm phòng" value={search} onChangeText={setSearch} />
          <Action
            disabled={!available.length || rooms.fetching}
            onPress={() => openRoom(available, true)}
          >
            Xác nhận tất cả phòng đủ điều kiện ({available.length})
          </Action>
          {!!chosen.length && (
            <Action secondary disabled={rooms.fetching} onPress={() => openRoom(chosen, true)}>
              Xác nhận phòng đã chọn ({chosen.length})
            </Action>
          )}
          {!rooms.error &&
            rooms.data?.rooms
              .filter((room) => room.roomNumber.toLowerCase().includes(search.trim().toLowerCase()))
              .map((room) => (
                <Box key={room.roomId}>
                  <Heading title={'Phòng ' + room.roomNumber} />
                  <Pill tone={roomNeedsAttestation(room) ? 'amber' : 'green'}>
                    {roomNeedsAttestation(room) ? 'Chưa được Owner xác nhận' : 'Đã xác nhận'}
                  </Pill>
                  <Text>
                    Đối chiếu {room.checkedCount}/{room.totalCount} nhóm tài sản
                  </Text>
                  {room.items.map((item) => (
                    <Text key={item.id}>
                      {item.name} · {item.quantity} {item.unit ?? ''}
                    </Text>
                  ))}
                  {!!room.blockedReason && (
                    <Text style={ui.red}>
                      Cần đối chiếu trên hồ sơ tài sản: {room.blockedReason}
                    </Text>
                  )}
                  {roomEligible(room) && (
                    <>
                      <Checkbox.Item
                        mode="android"
                        label="Chọn phòng"
                        status={selected.includes(room.roomId) ? 'checked' : 'unchecked'}
                        onPress={() =>
                          setSelected(
                            selected.includes(room.roomId)
                              ? selected.filter((id) => id !== room.roomId)
                              : [...selected, room.roomId],
                          )
                        }
                      />
                      <Action
                        secondary
                        disabled={rooms.fetching}
                        onPress={() => openRoom([room], false)}
                      >
                        Kiểm kê phòng
                      </Action>
                    </>
                  )}
                  {emptyRoomEligible(room) && (
                    <Action secondary disabled={rooms.fetching} onPress={() => setEmptyRoom(room)}>
                      Xác nhận không có tài sản
                    </Action>
                  )}
                </Box>
              ))}
          {rooms.data?.rooms.length === 0 && <Text>Chưa có phòng.</Text>}
        </>
      ) : (
        <>
          <QueryState {...common} />
          {!common.error && common.data && (
            <>
              <Text>
                Đã xác nhận {common.data.checkedCount}/{common.data.totalCount} nhóm tài sản
              </Text>
              {common.data.items.map((item) => (
                <Box key={item.id}>
                  <Heading title={item.name} detail={item.commonArea} />
                  <Text>
                    {item.quantity} {item.unit ?? ''} ·{' '}
                    {item.checked ? 'Đã xác nhận' : 'Chưa xác nhận'}
                  </Text>
                  {!!item.blockedReason && <Text style={ui.red}>Cần đối chiếu</Text>}
                </Box>
              ))}
              {!!common.data.requirementsId &&
                common.data.items.some((item) => !item.checked && !item.blockedReason) && (
                  <>
                    <Action disabled={common.fetching} onPress={() => openCommon(false)}>
                      Kiểm kê tài sản chung
                    </Action>
                    <Action secondary disabled={common.fetching} onPress={() => openCommon(true)}>
                      Xác nhận nhanh tài sản chung
                    </Action>
                  </>
                )}
            </>
          )}
        </>
      )}
    </>
  );
}

function InventoryEvidence({
  location,
  id,
  index,
}: {
  location: string;
  id: string;
  index: number;
}) {
  const { api, session } = useSession();
  const [open, setOpen] = useState(false);
  const path =
    '/api/v1/locations/' +
    encodeURIComponent(location) +
    '/setup-evidence/' +
    encodeURIComponent(id);
  const photo = usePrivatePhoto(
    session?.roles.includes('Owner') ? api : null,
    open ? path + ':preview' : null,
    (signal) =>
      Platform.OS === 'web'
        ? api!.request<Blob>(path + '?variant=preview', { signal }, 'blob')
        : api!.request<Uint8Array<ArrayBuffer>>(path + '?variant=preview', { signal }, 'bytes'),
  );
  return (
    <>
      <Action secondary onPress={() => setOpen(!open)}>
        {open ? 'Đóng ảnh' : 'Xem ảnh minh chứng ' + (index + 1)}
      </Action>
      {open && photo.uri && (
        <Image
          source={{ uri: photo.uri }}
          accessibilityLabel="Ảnh minh chứng kiểm kê"
          style={{ width: '100%', height: 220 }}
          resizeMode="contain"
        />
      )}
      {open && photo.loading && <Text>Đang tải ảnh…</Text>}
      {open && !!photo.error && (
        <Text style={ui.red}>Không xem được ảnh. Đóng ảnh và thử lại.</Text>
      )}
    </>
  );
}

function EmptyRoomConfirmation({
  location,
  room,
  stale,
  onClose,
  onSaved,
}: {
  location: string;
  room: RoomInventoryReviewRow;
  stale: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { api, session } = useSession();
  const query = useWorkspaceQuery<HandoverInventory>(
    '/api/v1/locations/' +
      location +
      '/room-inventory-review/' +
      room.roomId +
      '/handover-preparation',
    { cache: queryPolicies.rooms },
  );
  const [reason, setReason] = useState('');
  const [attestedToken, setAttestedToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const canSave =
    !stale &&
    !!session?.roles.includes('Owner') &&
    emptyRoomEligible(room) &&
    !!query.data?.stateToken &&
    !query.data.noAssetsConfirmed &&
    query.data.groups.length === 0 &&
    query.data.state !== 'NeedsReview' &&
    !query.fetching &&
    !query.error &&
    attestedToken === query.data.stateToken &&
    !!reason.trim() &&
    reason.trim().length <= 2000 &&
    !busy;
  async function save() {
    if (!api || !session?.roles.includes('Owner') || !query.data || !canSave || lock.current)
      return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await propertySetupClient((path, init) => api.request(path, init)).confirmNoAssets(
        location,
        room.roomId,
        { stateToken: query.data.stateToken, reason: reason.trim() },
      );
      onSaved();
    } catch (cause) {
      setError(errorMessage(cause));
      setAttestedToken('');
      query.reload();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <Box>
      <Heading title={'Xác nhận phòng ' + room.roomNumber + ' không có tài sản'} />
      <QueryState {...query} />
      {!!error && (
        <Text accessibilityRole="alert" style={ui.red}>
          {error}
        </Text>
      )}
      <Input
        label="Lý do xác nhận"
        value={reason}
        disabled={busy}
        onChange={(value) => {
          setReason(value);
          setAttestedToken('');
        }}
        multiline
      />
      <Checkbox.Item
        mode="android"
        label="Tôi đã kiểm tra thực tế và xác nhận phòng không có tài sản"
        status={attestedToken && attestedToken === query.data?.stateToken ? 'checked' : 'unchecked'}
        disabled={
          busy ||
          stale ||
          query.fetching ||
          !!query.error ||
          !query.data?.stateToken ||
          query.data.noAssetsConfirmed ||
          query.data.groups.length > 0 ||
          query.data.state === 'NeedsReview'
        }
        onPress={() =>
          setAttestedToken(
            attestedToken === query.data?.stateToken ? '' : (query.data?.stateToken ?? ''),
          )
        }
      />
      <Action disabled={!canSave} onPress={() => void save()}>
        Lưu xác nhận
      </Action>
      <Action secondary disabled={busy} onPress={onClose}>
        Quay lại
      </Action>
    </Box>
  );
}
