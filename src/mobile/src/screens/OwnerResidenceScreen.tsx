import { usePrivatePhoto } from '../lib/usePrivatePhoto';
import React, { useMemo, useState } from 'react';
import { Image } from 'react-native';
import { Checkbox, Text } from 'react-native-paper';
import { useLocalSearchParams } from 'expo-router';
import {
  residenceClient,
  residenceError,
  residenceStatus,
  residenceAlert,
  residenceKey,
  type ResidenceClient,
  type ResidencePage,
  type ResidenceTask,
} from '../../../../packages/client-core/src/residence';
import { useResidenceRecord } from '../../../../packages/client-core/src/useResidenceRecord';
import { dateOnly, displayContractDate } from '../../../../packages/client-core/src/contracts';
import { formatInstant } from '../../../../packages/client-core/src/localization';
import { useSession } from '../lib/SessionProvider';
import { useWorkspace } from '../features/workspace/WorkspaceProvider';
import { useWorkspaceQuery } from '../features/workspace/useWorkspaceQuery';
import { ownerQueuePolicy } from '../features/owner/ownerQueryPolicy';
import { Action, Box, Heading, Pill, ui } from '../components/WorkspaceKit';
import { ChoiceField, Input } from '../components/WorkflowControls';
import { QueryState, Pagination } from '../components/WorkspaceQueryState';

const validId = (value: string | undefined) =>
  !!value &&
  /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value) &&
  !/^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(value);
export function OwnerResidenceScreen() {
  const { api, session } = useSession();
  const params = useLocalSearchParams<{
    residentId?: string;
    contractId?: string;
    locationId?: string;
  }>();
  const service = useMemo(
    () => (api ? residenceClient((path, init, type) => api.request(path, init, type)) : null),
    [api],
  );
  if (!service || !session?.roles.includes('Owner'))
    return <Text>Chỉ Owner được xem và xác nhận hồ sơ này.</Text>;
  if (
    (params.residentId && !validId(params.residentId)) ||
    (params.contractId && !validId(params.contractId)) ||
    (params.locationId && !validId(params.locationId))
  )
    return <Text>Tham chiếu hồ sơ không hợp lệ.</Text>;
  return (
    <OwnerResidenceWorkspace
      key={`${session.userId}:${params.contractId}:${params.residentId}:${params.locationId}`}
      service={service}
      contractId={params.contractId}
      residentId={params.residentId}
      initialLocationId={params.locationId}
    />
  );
}

function OwnerResidenceWorkspace({
  service,
  contractId,
  residentId,
  initialLocationId = '',
}: {
  service: ResidenceClient;
  contractId?: string;
  residentId?: string;
  initialLocationId?: string;
}) {
  const { go } = useWorkspace();
  const [page, setPage] = useState(1),
    [status, setStatus] = useState('Completed'),
    [selectedContract, setSelectedContract] = useState('');
  const [locationId, setLocationId] = useState(initialLocationId);
  const locations = useWorkspaceQuery<{ id: string; label: string }[]>(
    residentId ? null : '/api/v1/capture/locations',
  );
  // A notification identifies the Resident. Resolve compound tenancy IDs through
  // the existing Owner-scoped workspace metadata endpoint, without scanning pages.
  const resident = useWorkspaceQuery<{
    tenancies: { contractId: string; status: string; residenceFrom: string }[];
  }>(residentId && !contractId ? `/api/v1/residents/${residentId}` : null);
  const tenancies = resident.data?.tenancies ?? [];
  const resolvedContract =
    contractId || selectedContract || (tenancies.length === 1 ? tenancies[0]!.contractId : '');
  const list = useWorkspaceQuery<ResidencePage>(
    residentId
      ? null
      : `/api/v1/residence-tasks?page=${page}&pageSize=20${status ? `&status=${status}` : ''}${locationId ? '&locationId=' + encodeURIComponent(locationId) : ''}`,
    { cache: ownerQueuePolicy },
  );
  return (
    <>
      <Heading
        title="Kết quả tạm trú"
        detail="Tenant đăng ký bên ngoài qua VNeID; Owner xác nhận kết quả trong BHOME"
      />
      <Action secondary onPress={() => go('approvals')}>
        Về trung tâm phê duyệt
      </Action>
      {residentId ? (
        <>
          {!contractId && <QueryState {...resident} />}
          {tenancies.length > 1 && (
            <ChoiceField
              label="Kỳ cư trú cần xem"
              value={selectedContract}
              options={[
                { id: '', label: 'Chọn kỳ cư trú' },
                ...tenancies.map((value) => ({
                  id: value.contractId,
                  label: `Từ ${displayContractDate(value.residenceFrom)} · ${value.status === 'Active' ? 'Đang thuê' : 'Theo lịch sử hợp đồng'}`,
                })),
              ]}
              onChange={setSelectedContract}
            />
          )}
          {!contractId && resident.data && !tenancies.length && (
            <Text>Không có kỳ cư trú trong phạm vi tài khoản.</Text>
          )}
          {resolvedContract && (
            <OwnerResidenceRecord
              key={`${resolvedContract}/${residentId}`}
              service={service}
              contractId={resolvedContract}
              residentId={residentId}
            />
          )}
        </>
      ) : (
        <>
          <ChoiceField
            label="Cơ sở"
            value={locationId}
            options={[
              { id: '', label: 'Tất cả cơ sở' },
              ...(Array.isArray(locations.data) ? locations.data : []),
            ]}
            onChange={(value) => {
              setLocationId(value);
              setPage(1);
            }}
          />
          {!!locations.error && (
            <Action secondary onPress={locations.reload}>
              Tải lại danh sách cơ sở
            </Action>
          )}
          <ChoiceField
            label="Trạng thái tạm trú"
            value={status}
            options={[
              { id: '', label: 'Tất cả' },
              ...Object.entries(residenceStatus).map(([id, label]) => ({ id, label })),
            ]}
            onChange={(value) => {
              setStatus(value);
              setPage(1);
            }}
          />
          <QueryState {...list} />
          {list.data?.items.length === 0 && <Text>Không có hồ sơ phù hợp.</Text>}
          {list.data?.items.map((item) => (
            <Box key={residenceKey(item)}>
              <Heading title={`${item.residentLabel} · Phòng ${item.roomNumber}`} />
              <Pill>
                {item.ownerConfirmed ? 'Owner đã xác nhận' : residenceStatus[item.status]}
              </Pill>
              <Text>
                Cư trú từ {displayContractDate(item.actualResidenceFrom ?? item.residenceFrom)}
              </Text>
              <Action
                onPress={() =>
                  go('owner-residence', {
                    contractId: item.contractId,
                    residentId: item.residentId,
                  })
                }
              >
                Xem kết quả và minh chứng
              </Action>
            </Box>
          ))}
          {list.data && (
            <Pagination
              page={page}
              total={list.data.totalCount}
              loading={list.loading}
              onChange={setPage}
            />
          )}
        </>
      )}
    </>
  );
}

function OwnerResidenceRecord({
  service,
  contractId,
  residentId,
}: {
  service: ResidenceClient;
  contractId: string;
  residentId: string;
}) {
  const { api } = useSession();
  const record = useResidenceRecord(service, contractId, residentId),
    task = record.task;
  const [note, setNote] = useState(''),
    [checked, setChecked] = useState(false);
  const imageKey = [
    'residence',
    task?.contractId,
    task?.residentId,
    task?.reference ?? task?.resultAt,
    record.revision,
  ].join(':');
  const photo = usePrivatePhoto(
    api ?? service,
    task?.hasEvidence ? imageKey + ':preview' : null,
    (signal) => service.image(task!, signal, 'preview'),
  );
  const uri = photo.uri;
  const photoError = photo.error ? residenceError(photo.error) : '';
  async function confirm() {
    if (
      !task ||
      task.status !== 'Completed' ||
      !task.hasEvidence ||
      task.ownerConfirmed ||
      !uri ||
      !checked ||
      !note.trim() ||
      note.trim().length > 1000 ||
      record.review ||
      record.busy ||
      record.loading
    )
      return;
    if (
      await record.mutate(() => service.confirm(task, note), 'Đã xác nhận kết quả trong BHOME.')
    ) {
      setChecked(false);
      setNote('');
      api?.queryCache.invalidate(['contracts', 'notifications']);
    }
  }
  return (
    <Box>
      <QueryState
        loading={record.loading}
        error={record.error}
        reload={() => {
          setChecked(false);
          void record.reload();
        }}
      />
      {!!record.notice && <Text>{record.notice}</Text>}
      {task && (
        <>
          <Heading title={`${task.residentLabel} · Phòng ${task.roomNumber}`} />
          <Pill>{task.ownerConfirmed ? 'Owner đã xác nhận' : residenceStatus[task.status]}</Pill>
          {task.resultAt && <Text>Có kết quả: {formatInstant(task.resultAt)}</Text>}
          {task.registrationExpiresOn && (
            <Text>Hết hạn tạm trú: {displayContractDate(task.registrationExpiresOn)}</Text>
          )}
          {!!residenceAlert(task) && <Text style={ui.red}>{residenceAlert(task)}</Text>}
          <Text>
            {task.householdCompleted
              ? 'Tất cả thành viên thuộc diện đăng ký đã được xác nhận.'
              : 'Còn thành viên thuộc diện đăng ký chưa hoàn thành.'}
          </Text>
          {!!photoError && <Text style={ui.red}>{photoError}</Text>}
          {!!uri && (
            <Image
              source={{ uri }}
              accessibilityLabel="Minh chứng kết quả tạm trú"
              resizeMode="contain"
              style={{ width: '100%', height: 280 }}
            />
          )}
          {!task.hasEvidence && <Text>Chưa có minh chứng kết quả.</Text>}
          {record.review && (
            <Action
              secondary
              disabled={record.loading || !!record.error}
              onPress={record.acknowledge}
            >
              Tôi đã đối chiếu hồ sơ tải lại
            </Action>
          )}
          {!!task.reference && (
            <ResidenceSettings
              key={task.reference}
              task={task}
              service={service}
              disabled={record.busy || record.review || record.loading || !!record.error}
              mutate={record.mutate}
            />
          )}
          {task.trackingActive && !task.accommodationConfirmed && (
            <AccommodationConfirmation
              task={task}
              service={service}
              disabled={
                record.busy || record.review || record.loading || !!record.error || !task.reference
              }
              mutate={record.mutate}
            />
          )}
          {task.accommodationConfirmed && (
            <Text>Đã ghi nhận xác nhận chỗ ở trên kênh chính thức.</Text>
          )}
          {task.registrationDeadline && (
            <Text>Hạn đăng ký {displayContractDate(task.registrationDeadline)}</Text>
          )}
          {!task.ownerConfirmed && task.status === 'Completed' && (
            <>
              <Input
                label="Ghi chú xác nhận"
                value={note}
                disabled={record.busy}
                onChange={(value) => {
                  setNote(value);
                  setChecked(false);
                }}
              />
              <Checkbox.Item
                mode="android"
                label="Tôi đã kiểm tra kết quả và minh chứng"
                status={checked ? 'checked' : 'unchecked'}
                disabled={record.busy || record.loading || !uri}
                onPress={() => setChecked((value) => !value)}
              />
              <Action
                disabled={
                  record.busy ||
                  record.loading ||
                  record.review ||
                  !uri ||
                  !checked ||
                  !note.trim() ||
                  note.trim().length > 1000
                }
                onPress={() => void confirm()}
              >
                Xác nhận kết quả trong BHOME
              </Action>
            </>
          )}
        </>
      )}
    </Box>
  );
}

function AccommodationConfirmation({
  task,
  service,
  disabled,
  mutate,
}: {
  task: import('../../../../packages/client-core/src/residence').ResidenceTask;
  service: ResidenceClient;
  disabled: boolean;
  mutate: (
    write: () => Promise<import('../../../../packages/client-core/src/residence').ResidenceTask>,
    message: string,
  ) => Promise<boolean>;
}) {
  const [note, setNote] = useState('');
  const [deadline, setDeadline] = useState('');
  const [error, setError] = useState('');
  const save = () => {
    if (disabled || !note.trim() || note.trim().length > 1000 || !task.reference) return;
    let date: string | null = null;
    try {
      if (deadline.trim()) date = dateOnly(deadline);
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    setError('');
    void mutate(
      () => service.confirmAccommodation(task, note, date),
      'Đã ghi nhận xác nhận chỗ ở.',
    );
  };
  return (
    <Box>
      <Input
        label="Ghi chú xác nhận chỗ ở trên kênh chính thức"
        value={note}
        onChange={setNote}
        disabled={disabled}
      />
      <Input
        label="Hạn đăng ký nếu đã xác định (dd/MM/yyyy)"
        value={deadline}
        onChange={(value) => {
          setDeadline(value);
          setError('');
        }}
        disabled={disabled}
      />
      {!!error && <Text style={ui.red}>{error}</Text>}
      <Action disabled={disabled || !note.trim() || note.length > 1000} onPress={save}>
        Ghi nhận xác nhận chỗ ở
      </Action>
    </Box>
  );
}

function ResidenceSettings({
  task,
  service,
  disabled,
  mutate,
}: {
  task: ResidenceTask;
  service: ResidenceClient;
  disabled: boolean;
  mutate: (write: () => Promise<ResidenceTask>, message: string) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [required, setRequired] = useState(task.registrationRequired !== false);
  const [expires, setExpires] = useState(task.registrationExpiresOn ?? '');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  async function save() {
    if (disabled || !task.reference || !reason.trim() || reason.trim().length > 1000) return;
    let date: string | null = null;
    try {
      if (expires.trim()) {
        date = dateOnly(expires);
        if (date < (task.actualResidenceFrom ?? task.residenceFrom))
          throw new Error('Ngày hết hạn không được trước ngày bắt đầu cư trú.');
      }
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    setError('');
    if (
      await mutate(
        () => service.configure(task, required, date, reason),
        'Đã cập nhật theo dõi tạm trú.',
      )
    ) {
      setReason('');
      setOpen(false);
    }
  }
  return (
    <Box>
      <Action secondary disabled={disabled} onPress={() => setOpen(!open)}>
        Cập nhật diện đăng ký và thời hạn
      </Action>
      {open && (
        <>
          <Text>
            Chỉ ghi nhận thông tin theo hồ sơ thực tế, không đăng ký trực tiếp với cơ quan nhà nước.
          </Text>
          <Checkbox.Item
            mode="android"
            label="Thành viên thuộc diện phải đăng ký"
            status={required ? 'checked' : 'unchecked'}
            disabled={disabled}
            onPress={() => setRequired(!required)}
          />
          <Input
            label="Ngày hết hạn tạm trú (dd/MM/yyyy)"
            value={expires}
            disabled={disabled}
            onChange={(value) => {
              setExpires(value);
              setError('');
            }}
          />
          <Input label="Lý do cập nhật" value={reason} disabled={disabled} onChange={setReason} />
          {!!error && <Text style={ui.red}>{error}</Text>}
          <Action
            disabled={disabled || !reason.trim() || reason.trim().length > 1000}
            onPress={() => void save()}
          >
            Lưu theo dõi
          </Action>
        </>
      )}
    </Box>
  );
}
