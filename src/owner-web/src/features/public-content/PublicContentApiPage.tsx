import { ValidatedInput } from '../../components/common/ValidatedForm';
import { TextField } from '../../components/common/ValidatedForm';
import { MoneyField } from '../../components/common/MoneyField';
import {
  contactPhoneError,
  normalizeContactPhone,
} from '../../../../../packages/client-core/src/contactPhone';
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Drawer,
  MenuItem,
  Paper,
  Stack,
  Tab,
  Tabs,
  Typography,
} from '@mui/material';
import {
  PageHeader,
  ConfirmDialog,
  StatusChip,
  FilterToolbar,
} from '../../components/common/PortalUI';
import { OwnerLocationPicker } from '../../components/common/OwnerSelectors';
import { OwnerFeedback } from '../../components/common/OwnerWorkspace';
import { ownerError, useOwnerAction, useOwnerQuery } from '../../hooks/useOwnerWorkspace';
import { vnd } from '../../../../../packages/client-core/src/contracts';
import { formatInstant } from '../../../../../packages/client-core/src/localization';
import { PublicRoomsWorkspace } from './PublicRoomsWorkspace';
import {
  PublicContentSessionContext,
  usePublicContentSession,
  usePublicSessionValue,
  type PublicContentDraft as Draft,
  type PublicContentSession,
} from './publicContentSession';
import { usePublicContentAction } from './usePublicContentAction';
interface Photo {
  index: number;
  contentType: string;
  length: number;
  url: string;
}
interface QueuedPhoto {
  id: string;
  file: File;
  status: 'pending' | 'uploading' | 'failed' | 'uncertain' | 'done';
  error?: string;
}
interface ContentSuggestions {
  locationId: string;
  name: string;
  address: string;
  roomTypes: {
    id: string;
    name: string;
    version: number;
    description: string;
    capacity: number;
    areaM2: number;
    amenities: string[];
    referenceRent: number | null;
    publicOverride?: {
      description: string;
      amenities: string[];
      indicativePrice: number | null;
      version: number;
    } | null;
  }[];
  rooms: {
    roomId: string;
    roomNumber: string;
    roomTypeId: string | null;
    roomType: string | null;
    areaM2: number | null;
    capacity: number;
    vacancy: string;
    amenities: string[];
    referenceRent: number | null;
    assets: string[];
    effectiveRent?: number | null;
  }[];
}
interface PublicContent {
  version?: number;
  locationId: string;
  roomId?: string;
  name?: string;
  address?: string;
  summary?: string;
  roomNumber?: string;
  floor?: string;
  capacity?: number;
  vacancy?: string;
  description?: string;
  contactPhone?: string | null;
  contactEmail?: string | null;
  indicativePrice?: string | number | null;
  amenities: string[];
  photos: Photo[];
  published: boolean;
  publicationStatus?: 'Draft' | 'Published' | 'Hidden';
  publishedAt: string | null;
}
export function PublicContentApiPage() {
  const session = usePublicContentSession();
  const [location, setLocation] = usePublicSessionValue(session, 'page:location', '');
  const [room, setRoom] = usePublicSessionValue(session, 'page:room', '');
  const [tab, setTab] = usePublicSessionValue(session, 'page:tab', 0);
  const drafts = session.drafts;
  const [busy, setBusy] = useState(false);
  const [templateBlocked, setTemplateBlocked] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const flush = useRef<(() => Promise<boolean>) | null>(null);
  async function navigate(next: () => void) {
    if (templateBlocked || bulkBusy) return;
    if (flush.current ? await flush.current() : !busy) next();
  }
  return (
    <PublicContentSessionContext.Provider value={session}>
      <Stack spacing={2}>
        <PageHeader title="Quản lý nội dung website" />
        <FilterToolbar>
          <OwnerLocationPicker
            value={location}
            change={(id) => {
              void navigate(() => {
                setLocation(id);
                setRoom('');
              });
            }}
            required
          />
        </FilterToolbar>
        {templateBlocked && (
          <Alert severity="info">
            Lưu hoặc hủy thay đổi mẫu công khai trước khi chuyển cơ sở, tab hoặc mở phòng khác.
          </Alert>
        )}
        {bulkBusy && (
          <Alert severity="info">
            Chờ xử lý hàng loạt hoàn tất trước khi chuyển cơ sở hoặc tab.
          </Alert>
        )}
        {!location && (
          <Alert severity="info">
            Chọn một cơ sở để quản lý thông tin công khai và danh sách phòng trên website.
          </Alert>
        )}
        {location && (
          <Tabs
            value={tab}
            onChange={(_, value: number) => {
              void navigate(() => {
                setTab(value);
                setRoom('');
              });
            }}
            aria-label="Phạm vi nội dung website"
          >
            <Tab label="Theo cơ sở" disabled={bulkBusy} />
            <Tab label="Theo phòng" disabled={bulkBusy} />
          </Tabs>
        )}
        {location && tab === 0 && (
          <ContentRecord
            key={`content-${location}`}
            target="locations"
            id={location}
            drafts={drafts}
            onBusy={setBusy}
            flushRef={flush}
          />
        )}
        {location && tab === 1 && (
          <>
            <PublicRoomsWorkspace
              key={location}
              location={location}
              onTemplateBlocked={setTemplateBlocked}
              onBulkBusy={setBulkBusy}
              onEdit={(id) => void navigate(() => setRoom(id))}
            />
            <Drawer
              anchor="right"
              open={!!room}
              onClose={() => void navigate(() => setRoom(''))}
              slotProps={{ paper: { sx: { width: { xs: '100%', sm: 680 }, p: 2 } } }}
            >
              {!!room && (
                <Stack spacing={1}>
                  <Button onClick={() => void navigate(() => setRoom(''))}>
                    Đóng chỉnh sửa phòng
                  </Button>
                  <ContentRecord
                    key={`content-${room}`}
                    target="rooms"
                    id={room}
                    drafts={drafts}
                    onBusy={setBusy}
                    flushRef={flush}
                  />
                </Stack>
              )}
            </Drawer>
          </>
        )}
      </Stack>
    </PublicContentSessionContext.Provider>
  );
}
export function ContentRecord({
  target,
  id,
  drafts,
  onBusy,
  flushRef,
}: {
  target: 'locations' | 'rooms';
  id: string;
  drafts?: Map<string, Draft>;
  onBusy?: (busy: boolean) => void;
  flushRef?: React.RefObject<(() => Promise<boolean>) | null>;
}) {
  const path = `/api/v1/public-content/${target}/${id}`;
  const session = usePublicContentSession();
  const [uploads, setUploads] = usePublicSessionValue<QueuedPhoto[]>(
    session,
    `uploads:${path}`,
    [],
    (queue) => queue.some((item) => item.status !== 'done'),
  );
  const q = useOwnerQuery<PublicContent>(['public-content', target, id], path);
  const location = useOwnerQuery<PublicContent>(
    ['public-content', 'locations', q.data?.locationId],
    `/api/v1/public-content/locations/${q.data?.locationId}`,
    target === 'rooms' && !!q.data?.locationId,
  );
  return (
    <>
      <OwnerFeedback busy={q.isFetching} error={q.error} />
      {target === 'rooms' && <OwnerFeedback busy={location.isFetching} error={location.error} />}
      {!!location.error && (
        <Button onClick={() => void location.refetch()}>Thử tải lại thông tin cơ sở</Button>
      )}
      {!!q.error && <Button onClick={() => void q.refetch()}>Thử tải lại nội dung</Button>}
      {!!q.error && q.data && (
        <Alert severity="warning">
          Chưa tải lại được nội dung mới nhất. Bản chỉnh sửa và yêu cầu ảnh hiện tại vẫn được giữ.
          Tải lại trước khi tiếp tục lưu.
        </Alert>
      )}
      {q.data && (
        <ContentEditor
          key={path}
          data={q.data}
          path={path}
          room={target === 'rooms'}
          drafts={drafts ?? session.drafts}
          session={session}
          onBusy={onBusy}
          flushRef={flushRef}
          uploads={uploads}
          setUploads={setUploads}
          location={location.data}
          reloadFailed={!!q.error}
          reload={() => void q.refetch()}
        />
      )}
    </>
  );
}
function ContentEditor({
  data: incoming,
  path,
  room,
  drafts,
  session,
  onBusy,
  flushRef,
  uploads,
  setUploads,
  location,
  reloadFailed,
  reload,
}: {
  data: PublicContent;
  path: string;
  room: boolean;
  drafts?: Map<string, Draft>;
  session: PublicContentSession;
  onBusy?: (busy: boolean) => void;
  flushRef?: React.RefObject<(() => Promise<boolean>) | null>;
  uploads: QueuedPhoto[];
  setUploads: React.Dispatch<React.SetStateAction<QueuedPhoto[]>>;
  location?: PublicContent;
  reloadFailed: boolean;
  reload: () => void;
}) {
  // Keep the editor mounted across query invalidation. An uncertain mutation must
  // retain its operation key, selected photo and confirmation, even after a GET.
  const [data, setData] = useState(incoming);
  const [seenIncoming, setSeenIncoming] = useState(incoming);
  const savedDraft = drafts?.get(path);
  const [baseVersion, setBaseVersion] = useState(savedDraft?.baseVersion ?? data.version);
  const fileInput = useRef<HTMLInputElement>(null);
  const [description, setDescription] = useState(
      savedDraft?.description ?? (room ? (data.description ?? '') : (data.summary ?? '')),
    ),
    [amenities, setAmenities] = useState(savedDraft?.amenities ?? data.amenities.join('\n'));
  const [phone, setPhone] = useState(savedDraft?.phone ?? data.contactPhone ?? ''),
    [email, setEmail] = useState(savedDraft?.email ?? data.contactEmail ?? ''),
    [price, setPrice] = useState(
      savedDraft?.price ?? (data.indicativePrice == null ? '' : String(data.indicativePrice)),
    );
  const [amenityInput, setAmenityInput] = useState(''),
    [confirm, setConfirm] = useState(''),
    [photoIndex, setPhotoIndex] = useState(-1),
    [preview, setPreview] = useState(false);
  const [photoOrder, setPhotoOrder] = useState(
    savedDraft
      ? [
          ...savedDraft.photoOrder.filter((i) => data.photos.some((p) => p.index === i)),
          ...data.photos.map((p) => p.index).filter((i) => !savedDraft.photoOrder.includes(i)),
        ]
      : data.photos.map((p) => p.index),
  );
  const action = usePublicContentAction(session, path);
  const [reuseRoom, setReuseRoom] = usePublicSessionValue(session, `reuse-room:${path}`, '');
  const [reuseIndex, setReuseIndex] = usePublicSessionValue<number | null>(
    session,
    `reuse-index:${path}`,
    null,
  );
  const [reuseKey, setReuseKey] = usePublicSessionValue<string>(
    session,
    `reuse-key:${path}`,
    '',
    Boolean,
  );
  const [reuseAttempt, setReuseAttempt] = usePublicSessionValue<{
    sourceRoomId: string;
    sourcePhotoIndex: number;
    expectedVersion: number;
    requestKey: string;
  } | null>(session, `reuse-attempt:${path}`, null);
  const reuseSource = useOwnerQuery<PublicContent>(
    ['public-content', 'rooms', reuseRoom],
    `/api/v1/public-content/rooms/${reuseRoom}`,
    room && !!reuseRoom,
  );
  const suggestions = useOwnerQuery<ContentSuggestions>(
    ['public-content', 'suggestions', data.locationId],
    `/api/v1/public-content/locations/${data.locationId}/suggestions`,
    !!data.locationId,
  );
  const roomSuggestion = suggestions.data?.rooms?.find((item) => item.roomId === data.roomId);
  const typeSuggestion = suggestions.data?.roomTypes?.find(
    (item) => item.id === roomSuggestion?.roomTypeId,
  );
  const suggestedAmenities = [
    ...new Set([
      ...(roomSuggestion?.amenities ?? []),
      ...(typeSuggestion?.publicOverride?.amenities ?? typeSuggestion?.amenities ?? []),
    ]),
  ];
  useEffect(() => {
    onBusy?.(action.busy);
    return () => onBusy?.(false);
  }, [action.busy, onBusy]);
  const emailError =
    !room && email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? 'Nhập email liên hệ hợp lệ.' : '';
  const invalid =
    !!emailError ||
    description.length > 2000 ||
    amenities.split('\n').filter((a) => a.trim()).length > 50 ||
    amenities.split('\n').some((a) => a.trim().length > 100);
  const phoneError = room ? '' : contactPhoneError(phone);
  const dirty =
    description !== (room ? (data.description ?? '') : (data.summary ?? '')) ||
    amenities !== data.amenities.join('\n') ||
    (!room && (phone !== (data.contactPhone ?? '') || email !== (data.contactEmail ?? ''))) ||
    (room && price !== (data.indicativePrice == null ? '' : String(data.indicativePrice))) ||
    photoOrder.join(',') !== data.photos.map((p) => p.index).join(',');
  const [savedFingerprint, setSavedFingerprint] = useState('');
  const fingerprint = JSON.stringify([description, amenities, phone, email, price, photoOrder]);
  const needsSave = dirty && savedFingerprint !== fingerprint;
  const conflict =
    needsSave && baseVersion != null && data.version != null && baseVersion !== data.version;
  const unfinishedUploads = uploads.some((item) => item.status !== 'done');
  const [navigationBlocked, setNavigationBlocked] = useState(false);
  const pendingSave = useRef<Promise<boolean> | null>(null);
  function acceptRecord(record: PublicContent) {
    drafts?.delete(path);
    setData(record);
    setBaseVersion(record.version);
    setDescription(room ? (record.description ?? '') : (record.summary ?? ''));
    setAmenities(record.amenities.join('\n'));
    setPhone(record.contactPhone ?? '');
    setEmail(record.contactEmail ?? '');
    setPrice(record.indicativePrice == null ? '' : String(record.indicativePrice));
    setPhotoOrder(record.photos.map((photo) => photo.index));
    setSavedFingerprint('');
  }
  if (!needsSave && baseVersion !== data.version) setBaseVersion(data.version);
  if (incoming !== seenIncoming) {
    setSeenIncoming(incoming);
    // A GET that started before a mutation must not roll back the accepted version.
    if (data.version == null || incoming.version == null || incoming.version >= data.version) {
      if (needsSave && baseVersion !== incoming.version) setData(incoming);
      else if (!needsSave) acceptRecord(incoming);
      else setData(incoming);
    }
  }
  useEffect(() => {
    if (needsSave) {
      drafts?.set(path, { baseVersion, description, amenities, phone, email, price, photoOrder });
    } else {
      drafts?.delete(path);
    }
  }, [
    drafts,
    path,
    baseVersion,
    description,
    amenities,
    phone,
    email,
    price,
    photoOrder,
    needsSave,
  ]);
  useEffect(() => {
    if (!needsSave && !unfinishedUploads && !action.busy && !reuseKey) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [needsSave, unfinishedUploads, action.busy, reuseKey]);
  async function save(operation = confirm) {
    if (conflict || reloadFailed) return false;
    if (operation === 'save' && (phoneError || invalid)) return false;
    if (pendingSave.current) return pendingSave.current;
    const ok = await action.run(
      async () => {
        let mutationVersion = baseVersion;
        if (
          operation === 'save' ||
          ((operation === 'publish' ||
            operation === 'upload' ||
            operation === 'delete' ||
            operation === 'reuse' ||
            operation === 'unpublish') &&
            needsSave)
        ) {
          const base = {
            ...(baseVersion != null ? { expectedVersion: baseVersion } : {}),
            ...(photoOrder.join(',') !== data.photos.map((p) => p.index).join(',')
              ? { photoOrder }
              : {}),
            amenities: amenities
              .split('\n')
              .map((a) => a.trim())
              .filter(Boolean),
          };
          const saved = await action.command<PublicContent>(
            path,
            'PUT',
            room
              ? { ...base, description, indicativePrice: price ? vnd(price) : null }
              : {
                  ...base,
                  summary: description,
                  contactPhone: normalizeContactPhone(phone) ?? null,
                  contactEmail: email.trim() || null,
                },
          );
          drafts?.delete(path);
          mutationVersion = saved.version ?? baseVersion;
          acceptRecord(saved);
          // Older test/legacy API responses without a version still acknowledge this
          // exact write; do not send the same draft again before publishing.
          if (saved.version == null) setSavedFingerprint(fingerprint);
        }
        if (operation === 'save') return;
        const versionQuery = mutationVersion == null ? '' : `?expectedVersion=${mutationVersion}`;
        if (operation === 'delete') {
          await action.command(`${path}/photos/${photoIndex}${versionQuery}`, 'DELETE');
          acceptRecord(await action.request<PublicContent>(path));
        } else if (operation === 'reuse') {
          if (!reuseRoom || reuseIndex == null || mutationVersion == null || !reuseKey) return;
          const input = reuseAttempt ?? {
            sourceRoomId: reuseRoom,
            sourcePhotoIndex: reuseIndex,
            expectedVersion: mutationVersion,
            requestKey: reuseKey,
          };
          setReuseAttempt(input);
          const saved = await action.command<PublicContent>(`${path}/photos/reuse`, 'POST', input);
          acceptRecord(saved);
          setReuseAttempt(null);
          setReuseRoom('');
          setReuseIndex(null);
          setReuseKey('');
        } else if (operation === 'upload') {
          let count = data.photos.length;
          for (const entry of uploads.filter(
            (item) => item.status === 'pending' || item.status === 'uncertain',
          )) {
            const update = (status: QueuedPhoto['status'], error?: string) =>
              setUploads((current) =>
                current.map((item) => (item.id === entry.id ? { ...item, status, error } : item)),
              );
            if (count >= 20 && entry.status !== 'uncertain') {
              update('failed', 'Album đã đủ 20 ảnh.');
              continue;
            }
            update('uploading');
            try {
              const saved = await action.request<PublicContent>(`${path}/photos`, {
                method: 'PUT',
                headers: { 'Content-Type': entry.file.type, 'Idempotency-Key': entry.id },
                body: entry.file,
              });
              count = saved.photos.length;
              acceptRecord(saved);
              update('done');
            } catch (error) {
              // Retry reuses the UUID and original bytes; server verifies hash and replay.
              update('uncertain', ownerError(error));
              continue;
            }
          }
        } else {
          acceptRecord(
            await action.command<PublicContent>(`${path}/${operation}${versionQuery}`, 'POST'),
          );
        }
        if (operation === 'upload' || operation === 'delete' || operation === 'publish')
          drafts?.delete(path);
      },
      operation === 'upload' ? '' : undefined,
    );
    if (ok) setConfirm('');
    return ok;
  }
  // Keep the current editor mounted until the server confirms the latest draft.
  const saveLatest = useRef<() => Promise<boolean>>(async () => true);
  useEffect(() => {
    saveLatest.current = async () => {
      if (unfinishedUploads || conflict || reuseKey || (reloadFailed && needsSave)) {
        setNavigationBlocked(true);
        return false;
      }
      if (pendingSave.current) return pendingSave.current;
      if (!needsSave) return !action.busy;
      if (invalid || phoneError || action.busy) return false;
      const work = save('save');
      pendingSave.current = work;
      try {
        return await work;
      } finally {
        pendingSave.current = null;
      }
    };
  });
  useEffect(() => {
    if (!flushRef) return;
    flushRef.current = () => saveLatest.current();
    return () => {
      flushRef.current = null;
    };
  }, [flushRef]);
  useEffect(() => {
    if (
      !needsSave ||
      invalid ||
      phoneError ||
      action.busy ||
      action.error ||
      confirm ||
      conflict ||
      reloadFailed
    )
      return;
    const timer = window.setTimeout(() => {
      void saveLatest.current();
    }, 900);
    return () => window.clearTimeout(timer);
  }, [
    needsSave,
    conflict,
    reloadFailed,
    invalid,
    phoneError,
    action.busy,
    action.error,
    confirm,
    description,
    amenities,
    phone,
    email,
    price,
    photoOrder,
  ]);
  return (
    <Paper variant="outlined" sx={{ p: { xs: 1.5, md: 2 } }}>
      <Stack spacing={2}>
        <OwnerFeedback busy={action.busy} error={action.error} notice={action.notice} />
        {conflict && (
          <Alert
            severity="warning"
            action={
              <Button
                onClick={() => {
                  setBaseVersion(data.version);
                  setPhotoOrder((current) => [
                    ...current.filter((index) =>
                      data.photos.some((photo) => photo.index === index),
                    ),
                    ...data.photos
                      .map((photo) => photo.index)
                      .filter((index) => !current.includes(index)),
                  ]);
                  setNavigationBlocked(false);
                }}
              >
                Dùng bản nháp của tôi
              </Button>
            }
          >
            Nội dung trên máy chủ đã thay đổi. Bản nháp của bạn vẫn được giữ. Hãy đối chiếu dữ liệu
            trước khi chọn lưu bản nháp của mình lên phiên bản mới.
          </Alert>
        )}
        {conflict && (
          <Paper variant="outlined" sx={{ p: 1 }}>
            <Typography variant="subtitle2">Nội dung máy chủ hiện tại</Typography>
            <Typography>{room ? data.description : data.summary}</Typography>
            <Typography>{data.amenities.join(' · ')}</Typography>
            <Typography>
              {room
                ? data.indicativePrice
                : [data.contactPhone, data.contactEmail].filter(Boolean).join(' · ')}
            </Typography>
            <Button onClick={() => acceptRecord(data)}>
              Bỏ bản nháp riêng, dùng nội dung máy chủ
            </Button>
          </Paper>
        )}
        {navigationBlocked && (unfinishedUploads || reuseKey) && (
          <Alert severity="warning">
            Hoàn thành thao tác ảnh hoặc bỏ lựa chọn ảnh trước khi đóng trình chỉnh sửa.
          </Alert>
        )}
        {!!action.error && (
          <Button disabled={action.busy} onClick={reload}>
            Tải lại danh sách ảnh và trạng thái
          </Button>
        )}
        <Typography variant="h6">{room ? `Phòng ${data.roomNumber}` : data.name}</Typography>
        <Typography>
          {data.address ||
            `Tầng ${data.floor ?? '—'} · Sức chứa ${data.capacity} · ${vacancyText(data.vacancy ?? '')}`}
        </Typography>
        <Typography variant="h6">{room ? 'Thông tin phòng' : 'Thông tin cơ sở'}</Typography>
        {room && roomSuggestion && (
          <Paper variant="outlined" sx={{ p: 1.5 }}>
            <Stack spacing={1}>
              <Typography variant="subtitle2">Gợi ý từ dữ liệu phòng</Typography>
              <Typography variant="body2">
                {roomSuggestion.roomType} · {roomSuggestion.areaM2 ?? '—'} m² ·{' '}
                {roomSuggestion.capacity} người
              </Typography>
              <Button
                disabled={action.busy}
                onClick={() => {
                  const suggestedDescription =
                    typeSuggestion?.publicOverride?.description ?? typeSuggestion?.description;
                  if (!description.trim() && suggestedDescription)
                    setDescription(suggestedDescription);
                  if (!price && roomSuggestion.effectiveRent != null)
                    setPrice(String(roomSuggestion.effectiveRent));
                  setAmenities(
                    [
                      ...new Set([
                        ...amenities
                          .split('\n')
                          .map((value) => value.trim())
                          .filter(Boolean),
                        ...suggestedAmenities,
                      ]),
                    ]
                      .slice(0, 50)
                      .join('\n'),
                  );
                }}
              >
                Điền gợi ý vào bản nháp
              </Button>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                {suggestedAmenities.map((item) => (
                  <Chip
                    key={item}
                    label={item}
                    disabled={
                      action.busy ||
                      amenities.split('\n').includes(item) ||
                      amenities.split('\n').filter(Boolean).length >= 50
                    }
                    onClick={() =>
                      setAmenities([...amenities.split('\n').filter(Boolean), item].join('\n'))
                    }
                  />
                ))}
              </Box>
            </Stack>
          </Paper>
        )}
        <StatusChip
          label={
            data.published
              ? 'Đã xuất bản'
              : data.publicationStatus === 'Hidden'
                ? 'Đã ẩn'
                : 'Chưa xuất bản'
          }
        />
        {data.publishedAt && (
          <Typography>Xuất bản lúc: {formatInstant(data.publishedAt)}</Typography>
        )}
        <TextField
          label={room ? 'Mô tả phòng' : 'Mô tả cơ sở'}
          multiline
          minRows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          slotProps={{ htmlInput: { maxLength: 2000 } }}
          disabled={action.busy}
        />
        <TextField
          helperText="Tối đa 50 tiện ích, mỗi mục không quá 100 ký tự."
          label="Tiện nghi (mỗi dòng một mục)"
          multiline
          minRows={2}
          value={amenities}
          onChange={(e) => setAmenities(e.target.value)}
          disabled={action.busy}
        />
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
          {[
            ...new Set(
              amenities
                .split('\n')
                .map((item) => item.trim())
                .filter(Boolean),
            ),
          ].map((item) => (
            <Chip
              key={item}
              label={item}
              disabled={action.busy}
              onDelete={() =>
                setAmenities(
                  amenities
                    .split('\n')
                    .filter((value) => value.trim() !== item)
                    .join('\n'),
                )
              }
            />
          ))}
        </Box>
        <Stack direction="row" spacing={1}>
          <TextField
            size="small"
            label="Thêm tiện nghi"
            value={amenityInput}
            onChange={(e) => setAmenityInput(e.target.value)}
            disabled={action.busy}
          />
          <Button
            disabled={
              action.busy ||
              !amenityInput.trim() ||
              amenityInput.trim().length > 100 ||
              amenities.split('\n').filter(Boolean).length >= 50
            }
            onClick={() => {
              setAmenities(
                [
                  ...new Set([
                    ...amenities
                      .split('\n')
                      .map((value) => value.trim())
                      .filter(Boolean),
                    amenityInput.trim(),
                  ]),
                ].join('\n'),
              );
              setAmenityInput('');
            }}
          >
            Thêm
          </Button>
        </Stack>
        {room ? (
          <MoneyField
            label="Giá tham khảo (VND)"
            value={price}
            onValueChange={(raw) => setPrice(raw)}
            disabled={action.busy}
          />
        ) : (
          <>
            <TextField
              label="Số điện thoại liên hệ"
              type="tel"
              value={phone}
              error={!!phoneError}
              helperText={phoneError}
              onChange={(e) => setPhone(e.target.value)}
              disabled={action.busy}
            />
            <TextField
              error={!!emailError}
              helperText={emailError}
              label="Email liên hệ"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={action.busy}
            />
          </>
        )}
        <Typography variant="h6">Xuất bản</Typography>
        <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 1 }}>
          <Button
            disabled={
              action.busy || reloadFailed || conflict || !needsSave || !!phoneError || invalid
            }
            onClick={() => setConfirm('save')}
          >
            Lưu bản nháp
          </Button>
          <Button disabled={action.busy} onClick={() => setPreview(!preview)}>
            {preview ? 'Đóng xem trước' : 'Xem trước nội dung'}
          </Button>
          <Button
            disabled={
              action.busy ||
              reloadFailed ||
              conflict ||
              unfinishedUploads ||
              !!reuseKey ||
              invalid ||
              !!phoneError ||
              !description.trim() ||
              (!room && !phone.trim() && !email.trim())
            }
            onClick={() => setConfirm('publish')}
          >
            Đăng lên website
          </Button>
          <Button
            disabled={action.busy || reloadFailed || conflict || !data.published}
            onClick={() => setConfirm('unpublish')}
          >
            Ẩn khỏi website
          </Button>
        </Stack>
        {needsSave && (
          <Alert severity="info">
            Bản nháp sẽ tự lưu. Khi xuất bản, hệ thống lưu nội dung trước khi đăng lên website.
          </Alert>
        )}
        {preview && (
          <Paper
            component="section"
            aria-label="Bản xem trước"
            variant="outlined"
            sx={{ p: { xs: 1.5, md: 2 } }}
          >
            <Alert severity="info">Bản xem trước — Chưa công khai</Alert>
            <Typography variant="h5" sx={{ mt: 2 }}>
              {room ? `Phòng ${data.roomNumber}` : data.name}
            </Typography>
            <Typography>
              {data.address ??
                `Tầng ${data.floor ?? '—'} · ${data.capacity} người · ${vacancyText(data.vacancy ?? '')}`}
            </Typography>
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', sm: 'repeat(2,minmax(0,1fr))' },
                gap: 2,
                my: 2,
              }}
            >
              {photoOrder.map((index) => {
                const photo = data.photos.find((p) => p.index === index);
                return photo ? (
                  <PrivatePhoto
                    key={index}
                    path={`${path}/photos/${index}`}
                    revision={photo.url + photo.length}
                  />
                ) : null;
              })}
            </Box>
            <Typography sx={{ whiteSpace: 'pre-wrap' }}>{description}</Typography>
            {room && location && (
              <Typography>
                {location.name} · {location.address} · {location.contactPhone} ·{' '}
                {location.contactEmail}
              </Typography>
            )}
            <Typography>{amenities.split('\n').filter(Boolean).join(' · ')}</Typography>
            {room ? (
              <Typography>
                Giá tham khảo:{' '}
                {price
                  ? new Intl.NumberFormat('vi-VN').format(Number(price)) + ' ₫ / tháng (tham khảo)'
                  : 'Liên hệ để biết giá'}
              </Typography>
            ) : (
              <Typography>
                Liên hệ: {phone} · {email}
              </Typography>
            )}
          </Paper>
        )}
        <Typography variant="h6">{room ? 'Ảnh phòng' : 'Ảnh cơ sở'}</Typography>
        {photoOrder.map((index, position) => {
          const photo = data.photos.find((p) => p.index === index);
          return photo ? (
            <Stack
              key={photo.index}
              spacing={1}
              sx={{ borderBottom: 1, borderColor: 'divider', pb: 2 }}
            >
              <Typography>{position === 0 ? 'Ảnh đại diện' : `Vị trí ${position + 1}`}</Typography>
              <Stack direction="row" useFlexGap sx={{ flexWrap: 'wrap', gap: 1 }}>
                <Button
                  disabled={action.busy || position === 0}
                  onClick={() => setPhotoOrder([index, ...photoOrder.filter((i) => i !== index)])}
                >
                  Đặt làm ảnh đại diện {photo.index + 1}
                </Button>
                <Button
                  disabled={action.busy || position === 0}
                  onClick={() => {
                    const next = [...photoOrder];
                    [next[position - 1], next[position]] = [next[position], next[position - 1]];
                    setPhotoOrder(next);
                  }}
                >
                  Đưa ảnh {photo.index + 1} lên trước
                </Button>
                <Button
                  disabled={action.busy || position === photoOrder.length - 1}
                  onClick={() => {
                    const next = [...photoOrder];
                    [next[position], next[position + 1]] = [next[position + 1], next[position]];
                    setPhotoOrder(next);
                  }}
                >
                  Đưa ảnh {photo.index + 1} xuống sau
                </Button>
              </Stack>
              <PrivatePhoto
                path={`${path}/photos/${photo.index}`}
                revision={photo.url + photo.length}
              />
              <Typography>
                Ảnh {photo.index + 1} · {photo.contentType} · {photo.length} byte
              </Typography>
              <Button
                disabled={action.busy || reloadFailed || conflict || invalid || !!phoneError}
                onClick={() => {
                  setPhotoIndex(photo.index);
                  setConfirm('delete');
                }}
              >
                Xóa ảnh {photo.index + 1}
              </Button>
            </Stack>
          ) : null;
        })}
        {room && !!suggestions.data?.rooms?.some((item) => item.roomId !== data.roomId) && (
          <Paper variant="outlined" sx={{ p: 1.5 }}>
            <Stack spacing={1}>
              <Typography variant="subtitle2">
                Dùng lại ảnh công khai từ phòng cùng cơ sở
              </Typography>
              <TextField
                select
                label="Phòng nguồn ảnh"
                value={reuseRoom}
                disabled={action.busy}
                onChange={(e) => {
                  setReuseRoom(e.target.value);
                  setReuseIndex(null);
                  setReuseKey('');
                  setReuseAttempt(null);
                }}
              >
                <MenuItem value="">Chọn phòng</MenuItem>
                {suggestions.data.rooms
                  .filter((item) => item.roomId !== data.roomId)
                  .map((item) => (
                    <MenuItem key={item.roomId} value={item.roomId}>
                      {item.roomNumber}
                    </MenuItem>
                  ))}
              </TextField>
              <OwnerFeedback busy={reuseSource.isFetching} error={reuseSource.error} />
              {reuseSource.data?.photos?.map((photo) => (
                <Box key={photo.index}>
                  <PrivatePhoto
                    path={`/api/v1/public-content/rooms/${reuseRoom}/photos/${photo.index}`}
                    revision={photo.url + photo.length}
                  />
                  <Button
                    variant={reuseIndex === photo.index ? 'contained' : 'outlined'}
                    disabled={action.busy}
                    onClick={() => {
                      if (reuseIndex === photo.index && reuseKey) return;
                      setReuseIndex(photo.index);
                      setReuseKey(crypto.randomUUID());
                      setReuseAttempt(null);
                    }}
                  >
                    Chọn ảnh nguồn {photo.index + 1}
                  </Button>
                </Box>
              ))}
              <Button
                disabled={
                  action.busy ||
                  reloadFailed ||
                  conflict ||
                  reuseIndex == null ||
                  data.version == null ||
                  data.photos.length >= 20 ||
                  invalid ||
                  !!phoneError
                }
                onClick={() => setConfirm('reuse')}
              >
                Thêm ảnh nguồn vào bản nháp
              </Button>
              {reuseKey && (
                <Button
                  disabled={action.busy}
                  onClick={() => {
                    setReuseIndex(null);
                    setReuseKey('');
                    setReuseAttempt(null);
                    setNavigationBlocked(false);
                  }}
                >
                  Bỏ chọn ảnh nguồn
                </Button>
              )}
            </Stack>
          </Paper>
        )}
        <ValidatedInput
          ref={fileInput}
          aria-label="Ảnh công khai mới"
          type="file"
          hidden
          accept="image/png,image/jpeg"
          multiple
          disabled={action.busy}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            if (!files.length) return;
            setUploads((current) => [
              ...current.filter((item) => item.status !== 'done'),
              ...files.map((file): QueuedPhoto => {
                const valid =
                  file.size > 0 &&
                  file.size <= 5 * 1024 * 1024 &&
                  ['image/png', 'image/jpeg'].includes(file.type);
                return {
                  id: crypto.randomUUID(),
                  file,
                  status: valid ? 'pending' : 'failed',
                  error: valid ? undefined : 'Chọn ảnh PNG/JPEG không quá 5 MB.',
                };
              }),
            ]);
            e.target.value = '';
            setConfirm('upload');
          }}
        />
        <Stack direction="row" useFlexGap sx={{ gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
          <Button disabled={action.busy} onClick={() => fileInput.current?.click()}>
            Chọn ảnh công khai
          </Button>
          <Typography variant="body2">
            {uploads.filter((item) => item.status === 'pending').length} ảnh chờ tải
          </Typography>
        </Stack>
        {uploads.some((entry) => entry.status === 'uncertain') && (
          <Alert severity="warning">
            Có ảnh chưa được máy chủ xác nhận. Kiểm tra album và thử lại đúng ảnh chưa hoàn tất.
          </Alert>
        )}
        {uploads.map((entry) => (
          <Stack key={entry.id} direction="row" sx={{ alignItems: 'center' }} spacing={1}>
            <Typography variant="body2" sx={{ flex: 1, overflowWrap: 'anywhere' }}>
              {entry.file.name} ·{' '}
              {
                {
                  pending: 'Chờ tải',
                  uploading: 'Đang tải',
                  done: 'Đã tải',
                  failed: 'Lỗi',
                  uncertain: 'Cần kiểm tra album',
                }[entry.status]
              }
              {entry.error ? ` · ${entry.error}` : ''}
            </Typography>
            {entry.status === 'uncertain' && (
              <Button
                disabled={action.busy || reloadFailed || conflict || invalid || !!phoneError}
                onClick={() => {
                  setConfirm('upload');
                }}
              >
                Thử lại ảnh {entry.file.name}
              </Button>
            )}
            {entry.status !== 'uploading' && (
              <Button
                disabled={action.busy}
                onClick={() =>
                  setUploads((current) => current.filter((item) => item.id !== entry.id))
                }
              >
                Bỏ ảnh
              </Button>
            )}
          </Stack>
        ))}
        <Button
          disabled={
            !uploads.some((item) => item.status === 'pending' || item.status === 'uncertain') ||
            action.busy ||
            reloadFailed ||
            conflict ||
            invalid ||
            !!phoneError
          }
          onClick={() => setConfirm('upload')}
        >
          Tải ảnh được phép công khai
        </Button>
        <Alert severity="info">
          PNG/JPEG, tối đa 5 MB mỗi ảnh và 20 ảnh. Lưu bản nháp trước khi tải/xóa ảnh. Ảnh đầu là
          ảnh đại diện; lưu thứ tự và xuất bản để áp dụng. Kiểm tra danh sách ảnh sau lỗi mạng trước
          khi tải lại. Xuất bản phòng còn phụ thuộc trạng thái xuất bản cơ sở theo kiểm tra máy chủ.
        </Alert>
        <ConfirmDialog
          open={!!confirm}
          title={
            {
              save: 'Lưu bản nháp',
              publish: 'Xuất bản thông tin đã duyệt',
              unpublish: 'Gỡ thông tin khỏi website',
              delete: 'Xóa ảnh khỏi bản nháp',
              upload: 'Duyệt và tải ảnh công khai',
              reuse: 'Duyệt ảnh dùng lại',
            }[confirm] ?? ''
          }
          busy={action.busy}
          error={action.error}
          onClose={() => setConfirm('')}
          onConfirm={() => {
            if (!invalid && !phoneError) void save();
          }}
        >
          {confirm === 'publish' || confirm === 'upload' || confirm === 'reuse'
            ? 'Xác nhận nội dung/ảnh chỉ chứa thông tin được phép cho khách xem, không có giấy tờ định danh hoặc dữ liệu Tenant.'
            : 'Thay đổi được lưu trên máy chủ. Lưu bản nháp và xóa ảnh khỏi bản nháp không thay đổi phiên bản khách đang xem. Xuất bản lại để cập nhật website; gỡ xuất bản vẫn giữ nội dung đã nhập.'}
        </ConfirmDialog>
      </Stack>
    </Paper>
  );
}
function vacancyText(value: string) {
  return (
    {
      Available: 'Còn trống',
      OnHold: 'Đang giữ chỗ',
      Occupied: 'Đã có người ở',
      Unavailable: 'Tạm ngừng cho thuê',
    }[value] ?? 'Chưa xác định'
  );
}
function PrivatePhoto({ path, revision }: { path: string; revision: string }) {
  const action = useOwnerAction();
  const request = action.request;
  const [attempt, setAttempt] = useState(0);
  const [image, setImage] = useState<{ url: string; path: string; revision: string } | null>(null),
    [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let url = '';
    void request<Blob>(path, { signal: controller.signal }, 'blob').then(
      (blob) => {
        if (!controller.signal.aborted) {
          url = URL.createObjectURL(blob);
          setImage({ url, path, revision });
          setError(false);
        }
      },
      () => {
        if (!controller.signal.aborted) setError(true);
      },
    );
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [request, path, revision, attempt]);
  return error ? (
    <Alert
      severity="warning"
      action={
        <Button
          onClick={() => {
            setError(false);
            setAttempt((a) => a + 1);
          }}
        >
          Thử lại ảnh
        </Button>
      }
    >
      Không tải được ảnh xem trước có xác thực.
    </Alert>
  ) : image?.path === path && image.revision === revision ? (
    <Box
      component="img"
      src={image.url}
      onError={() => setError(true)}
      alt="Ảnh công khai đã lưu"
      sx={{ maxWidth: '100%', maxHeight: 280, objectFit: 'contain' }}
    />
  ) : (
    <Typography>Đang tải ảnh…</Typography>
  );
}
