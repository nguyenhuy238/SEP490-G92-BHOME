import React, { useCallback, useMemo, useState } from 'react';
import { View, StyleSheet, useWindowDimensions } from 'react-native';
import {
  ActivityIndicator,
  Button,
  Checkbox,
  IconButton,
  Icon,
  ProgressBar,
  RadioButton,
  TouchableRipple,
  Dialog,
  Portal,
  Text,
  TextInput,
} from 'react-native-paper';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import {
  residenceAction,
  residenceAlert,
  residenceClient,
  residenceKey,
  residencePayload,
  residenceStatus,
  residenceError,
  type ResidenceClient,
  type ResidenceTask,
} from '../../../../../packages/client-core/src/residence';
import { useResidenceRecord } from '../../../../../packages/client-core/src/useResidenceRecord';
import { useResidenceList } from '../../../../../packages/client-core/src/useResidenceList';
import { dateOnly, displayContractDate } from '../../../../../packages/client-core/src/contracts';
import { formatInstant } from '../../../../../packages/client-core/src/localization';
import { useSession } from '../../lib/SessionProvider';
import { useWorkspaceHeaderRefresh } from '../../components/WorkspaceHeaderContext';
import { ChoiceField } from '../../components/WorkflowControls';
import { ContractDateField } from '../../components/ContractDateField';
import { KeyboardFormScrollView } from '../../components/KeyboardFormScrollView';
import { ResidenceEvidence } from '../residence/ResidenceEvidence';
import { colors as c } from '../../theme/theme';

export function TenantResidenceScreen() {
  const params = useLocalSearchParams<{
    contractId?: string | string[];
    residentId?: string | string[];
  }>();
  const contractId = typeof params.contractId === 'string' ? params.contractId : '';
  const residentId = typeof params.residentId === 'string' ? params.residentId : '';
  const { api, session } = useSession();
  const client = useMemo(
    () => (api ? residenceClient((path, init, type) => api.request(path, init, type)) : null),
    [api],
  );
  const validId = (value: string) =>
    /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value) &&
    value !== '00000000-0000-0000-0000-000000000000';
  if (
    (contractId && !validId(contractId)) ||
    (residentId && !validId(residentId)) ||
    Array.isArray(params.contractId) ||
    Array.isArray(params.residentId)
  )
    return <Text>Liên kết hồ sơ tạm trú không hợp lệ.</Text>;
  if (residentId && !contractId)
    return <Text>Liên kết hồ sơ không còn đầy đủ. Hãy mở lại từ thông báo.</Text>;
  if (!client || !session?.roles.includes('Tenant'))
    return <Text>Bạn cần tài khoản Khách thuê để xem hồ sơ tạm trú.</Text>;
  return (
    <ResidenceList
      key={`${session.userId}:${contractId}:${residentId}`}
      api={client}
      contractId={contractId}
      residentId={residentId}
    />
  );
}
function ResidenceList({
  api,
  contractId,
  residentId,
}: {
  api: ResidenceClient;
  contractId: string;
  residentId: string;
}) {
  const list = useResidenceList(api, '', '', contractId);
  const [selected, setSelected] = useState('');
  const [target, setTarget] = useState<{ task?: ResidenceTask; error?: string } | null>(null);
  React.useEffect(() => {
    if (!residentId) return;
    const controller = new AbortController();
    void api.get(contractId, residentId, controller.signal).then(
      (task) => {
        if (!controller.signal.aborted) setTarget({ task });
      },
      (error) => {
        if (!controller.signal.aborted) setTarget({ error: residenceError(error) });
      },
    );
    return () => controller.abort();
  }, [api, contractId, residentId]);
  const [roster, setRoster] = useState<{
    contractId: string;
    items: ResidenceTask[];
    error: string;
  } | null>(null);
  const reload = list.reload;
  useFocusEffect(
    useCallback(() => {
      reload();
    }, [reload]),
  );
  const inShell = useWorkspaceHeaderRefresh(reload, list.loading, { title: 'Theo dõi tạm trú' });
  const items = list.data?.items ?? [];
  const current =
    items.find((task) => residenceKey(task) === selected) ??
    roster?.items.find((task) => residenceKey(task) === selected) ??
    (residentId ? target?.task : items[0]);
  const activeContract = current?.contractId;
  React.useEffect(() => {
    if (!activeContract || !list.data) return;
    const controller = new AbortController();
    // Read every page for this contract so a household is never counted from a partial page.
    void (async () => {
      try {
        const first = await api.list(1, controller.signal, { contractId: activeContract });
        const pages = await Promise.all(
          Array.from(
            { length: Math.max(0, Math.ceil(first.totalCount / first.pageSize) - 1) },
            (_, index) => api.list(index + 2, controller.signal, { contractId: activeContract }),
          ),
        );
        const members = [first, ...pages]
          .flatMap((page) => page.items)
          .filter((task) => task.contractId === activeContract);
        if (!controller.signal.aborted)
          setRoster({
            contractId: activeContract,
            items: [...new Map(members.map((task) => [residenceKey(task), task])).values()],
            error: '',
          });
      } catch {
        if (!controller.signal.aborted)
          setRoster({
            contractId: activeContract,
            items: [],
            error: 'Chưa tải đủ hồ sơ thành viên. Hãy thử tải lại.',
          });
      }
    })();
    return () => controller.abort();
  }, [api, activeContract, list.data]);
  const members =
    roster && roster.contractId === activeContract && !roster.error
      ? roster.items
      : items.filter((item) => item.contractId === activeContract);
  return (
    <>
      {!inShell && (
        <View style={s.row}>
          <Text variant="titleMedium" style={s.grow}>
            Theo dõi tạm trú
          </Text>
          <IconButton
            icon="refresh"
            accessibilityLabel="Tải lại hồ sơ tạm trú"
            disabled={list.loading}
            onPress={reload}
          />
        </View>
      )}
      {list.loading && <ActivityIndicator size="small" />}
      {residentId && !target && <ActivityIndicator accessibilityLabel="Đang mở hồ sơ tạm trú" />}
      {target?.error && (
        <Text accessibilityRole="alert" style={s.error}>
          {target.error}
        </Text>
      )}
      {!!list.error && (
        <View style={s.card}>
          <Text accessibilityRole="alert" style={s.error}>
            {list.error}
          </Text>
          <Button compact onPress={reload}>
            Thử lại
          </Button>
        </View>
      )}
      {!residentId && !list.loading && !list.error && !items.length && (
        <Text>Chưa có hồ sơ theo dõi tạm trú.</Text>
      )}
      {new Set(items.map((item) => item.contractId)).size > 1 && (
        <ChoiceField
          label="Phòng đang thuê"
          value={current ? residenceKey(current) : ''}
          options={items.map((task) => ({
            id: residenceKey(task),
            label: `Phòng ${task.roomNumber} · ${task.residentLabel}`,
          }))}
          onChange={setSelected}
        />
      )}
      {roster && roster.contractId === activeContract && !!roster.error && (
        <View style={s.card}>
          <Text accessibilityRole="alert" style={s.error}>
            {roster.error}
          </Text>
          <Button onPress={reload}>Thử tải lại thành viên</Button>
        </View>
      )}
      {current && !list.error && (
        <ResidenceRecord
          key={residenceKey(current)}
          api={api}
          contractId={current.contractId}
          residentId={current.residentId}
          listRecord={current}
          members={members}
          membersComplete={!!roster && roster.contractId === activeContract && !roster.error}
          onSelectMember={setSelected}
          onUpdated={reload}
        />
      )}
      {list.data && list.data.totalCount > list.data.pageSize && (
        <View style={s.row}>
          <IconButton
            icon="chevron-left"
            accessibilityLabel="Trang hồ sơ trước"
            disabled={list.loading || list.page === 1}
            onPress={() => list.setPage(list.page - 1)}
          />
          <Text>Trang {list.page}</Text>
          <IconButton
            icon="chevron-right"
            accessibilityLabel="Trang hồ sơ sau"
            disabled={list.loading || list.page * list.data.pageSize >= list.data.totalCount}
            onPress={() => list.setPage(list.page + 1)}
          />
        </View>
      )}
    </>
  );
}
function ResidenceRecord({
  api,
  contractId,
  residentId,
  listRecord,
  members,
  onSelectMember,
  membersComplete,
  onUpdated,
}: {
  api: ResidenceClient;
  contractId: string;
  residentId: string;
  listRecord: ResidenceTask;
  members: ResidenceTask[];
  onSelectMember: (key: string) => void;
  membersComplete: boolean;
  onUpdated: () => void;
}) {
  const record = useResidenceRecord(api, contractId, residentId);
  const reload = record.reload;
  React.useEffect(() => {
    void reload();
  }, [listRecord, reload]);
  return (
    <>
      {record.loading && <ActivityIndicator size="small" />}
      {!!record.error && (
        <Text accessibilityRole="alert" style={s.error}>
          {record.error}
        </Text>
      )}
      {!!record.notice && (
        <Text accessibilityRole="alert" style={{ color: c.primary }}>
          {record.notice}
        </Text>
      )}
      {!record.task && !record.loading && (
        <Button compact onPress={() => void record.reload()}>
          Thử lại hồ sơ
        </Button>
      )}
      {record.review && (
        <View style={s.card}>
          <Text>
            Hãy tải lại và đối chiếu hồ sơ trước khi tiếp tục. Nội dung đang nhập vẫn được giữ.
          </Text>
          <Button
            compact
            disabled={record.loading || record.busy}
            onPress={() => void record.reload()}
          >
            Kiểm tra dữ liệu mới
          </Button>
          {!record.error && !record.loading && (
            <Checkbox.Item
              mode="android"
              label="Tôi đã đối chiếu dữ liệu mới"
              status="unchecked"
              onPress={record.acknowledge}
            />
          )}
        </View>
      )}
      {record.task && (
        <ResidenceContent
          api={api}
          record={record}
          task={record.task}
          members={members}
          onSelectMember={onSelectMember}
          membersComplete={membersComplete}
          onUpdated={onUpdated}
        />
      )}
    </>
  );
}
function ResidenceContent({
  api,
  record,
  task,
  members,
  onSelectMember,
  membersComplete,
  onUpdated,
}: {
  api: ResidenceClient;
  record: ReturnType<typeof useResidenceRecord>;
  task: ResidenceTask;
  members: ResidenceTask[];
  onSelectMember: (key: string) => void;
  membersComplete: boolean;
  onUpdated: () => void;
}) {
  const { width } = useWindowDimensions();
  const [details, setDetails] = useState(false);
  const [memberDetails, setMemberDetails] = useState(false);
  const [reportResult, setReportResult] = useState(task.status === 'Completed');
  const [selectedMembers, setSelectedMembers] = useState([task.residentId]);
  const [expiresOn, setExpiresOn] = useState(() =>
    task.registrationExpiresOn ? displayContractDate(task.registrationExpiresOn) : '',
  );
  const [actual, setActual] = useState(() =>
    displayContractDate(task.actualResidenceFrom ?? task.residenceFrom),
  );
  const [resultDate, setResultDate] = useState(''),
    [resultTime, setResultTime] = useState('');
  const [note, setNote] = useState(''),
    [error, setError] = useState('');
  const [editing, setEditing] = useState(false),
    [resetConfirmed, setResetConfirmed] = useState(false);
  const [guide, setGuide] = useState(false),
    [history, setHistory] = useState(false);
  const [additional, setAdditional] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [pendingPhotos, setPendingPhotos] = useState(false);
  const formScroll = React.useRef<React.ComponentRef<typeof KeyboardFormScrollView>>(null);
  const household =
    members.length > 1 && members.some((member) => member.residentRole === 'CoOccupant');
  const completed = task.status === 'Completed';
  const known = ['Pending', 'InProgress', 'Completed'].includes(task.status);
  const disabled = record.busy || record.loading || record.review;
  async function save() {
    if (disabled || !known || (task.ownerConfirmed && !resetConfirmed)) return;
    setError('');
    const errors: Record<string, string> = {};
    if (!actual.trim()) errors.actual = 'Nhập ngày cư trú thực tế.';
    try {
      if (dateOnly(actual) < task.residenceFrom)
        errors.actual = 'Ngày cư trú thực tế không được trước ngày bắt đầu cư trú.';
    } catch {
      errors.actual = 'Nhập ngày cư trú theo dd/MM/yyyy.';
    }
    if (expiresOn.trim()) {
      try {
        dateOnly(expiresOn);
      } catch {
        errors.expiresOn = 'Nhập ngày hết hạn theo dd/MM/yyyy.';
        setAdditional(true);
        requestAnimationFrame(() => formScroll.current?.scrollToEnd({ animated: true }));
      }
    }
    if (reportResult && !resultDate.trim()) errors.resultDate = 'Nhập ngày có kết quả thực tế.';
    if (reportResult && resultDate.trim()) {
      try {
        dateOnly(resultDate);
      } catch {
        errors.resultDate = 'Nhập ngày có kết quả theo dd/MM/yyyy.';
      }
    }
    if (reportResult && !/^([01]\d|2[0-3]):[0-5]\d$/.test(resultTime))
      errors.resultTime = 'Nhập giờ theo HH:mm.';
    if (reportResult && !task.hasEvidence)
      errors.evidence = 'Tải ảnh minh chứng lên trước khi gửi kết quả.';
    setFieldErrors(errors);
    if (Object.keys(errors).length) return;
    try {
      const body = residencePayload(
        task,
        actual,
        resultDate,
        resultTime,
        note,
        reportResult,
        expiresOn,
      );
      if (
        await record.mutate(
          () => api.update(task, body),
          task.status === 'Pending'
            ? 'Đã cập nhật tiến độ đăng ký.'
            : 'Đã ghi nhận kết quả trong BHOME.',
        )
      ) {
        setNote('');
        setEditing(false);
        setResetConfirmed(false);
        onUpdated();
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Kiểm tra thông tin đã nhập.');
    }
  }
  const entries = [...task.history].reverse();
  return (
    <KeyboardFormScrollView ref={formScroll} contentContainerStyle={s.page}>
      <View style={[s.layout, width >= 900 && s.wide]}>
        <View style={[s.sidebar, width >= 900 && s.sidebarWide]}>
          <View style={s.hero}>
            <View style={s.row}>
              <Icon source="home-outline" size={26} color={c.blue} />
              <View style={s.grow}>
                <Text variant="titleLarge" style={s.title}>
                  Phòng {task.roomNumber}
                </Text>
                {!!task.locationName && <Text style={s.muted}>{task.locationName}</Text>}
              </View>
            </View>
            <Text style={s.muted}>{task.residentLabel}</Text>
            <View
              style={[
                s.badge,
                {
                  backgroundColor: task.ownerConfirmed
                    ? c.greenSoft
                    : completed
                      ? c.amberSoft
                      : c.tint,
                },
              ]}
            >
              <Icon
                source={
                  task.ownerConfirmed
                    ? 'check-circle-outline'
                    : completed
                      ? 'clock-outline'
                      : 'information-outline'
                }
                size={18}
                color={task.ownerConfirmed ? c.green : completed ? c.amber : c.blue}
              />
              <Text
                style={{
                  color: task.ownerConfirmed ? c.green : completed ? c.amber : c.blue,
                  fontWeight: '600',
                  flexShrink: 1,
                }}
              >
                {task.ownerConfirmed
                  ? 'Chủ nhà đã xác nhận'
                  : completed
                    ? 'Chờ chủ nhà xác nhận'
                    : (residenceStatus[task.status] ?? 'Chưa xác định trạng thái')}
              </Text>
            </View>
            <Text style={s.description}>
              {task.registrationRequired === false
                ? 'Chủ nhà đã ghi nhận bạn không thuộc diện phải đăng ký. Xem thêm trong thông tin cư trú.'
                : !known
                  ? 'Chưa xác định được trạng thái hồ sơ. Hãy tải lại hoặc liên hệ chủ nhà.'
                  : task.ownerConfirmed
                    ? 'Kết quả của bạn đã được chủ nhà xác nhận trong BHome.'
                    : completed
                      ? 'Bạn đã gửi kết quả. Chủ nhà sẽ kiểm tra và xác nhận minh chứng.'
                      : task.status === 'Pending'
                        ? 'Đăng ký trên VNeID, sau đó cập nhật tiến độ tại đây.'
                        : 'Sau khi có kết quả đăng ký, hãy tải minh chứng và gửi cho chủ nhà.'}
            </Text>
            {!!residenceAlert(task) && (
              <Text accessibilityRole="alert" style={s.error}>
                {residenceAlert(task)}
              </Text>
            )}
            {household && membersComplete && (
              <View style={s.block}>
                <Text style={s.title}>
                  {
                    members.filter(
                      (m) =>
                        m.ownerConfirmed &&
                        m.status === 'Completed' &&
                        m.registrationRequired !== false,
                    ).length
                  }
                  /{members.filter((m) => m.registrationRequired !== false).length} thành viên đã
                  được chủ nhà xác nhận
                </Text>
                <ProgressBar
                  progress={
                    members.filter(
                      (m) =>
                        m.ownerConfirmed &&
                        m.status === 'Completed' &&
                        m.registrationRequired !== false,
                    ).length /
                    Math.max(1, members.filter((m) => m.registrationRequired !== false).length)
                  }
                  color={c.green}
                  style={{ height: 6, borderRadius: 3 }}
                />
                <Button onPress={() => setMemberDetails(!memberDetails)}>
                  {memberDetails ? 'Thu gọn thành viên' : 'Xem trạng thái từng thành viên'}
                </Button>
                {memberDetails &&
                  members.map((m) => (
                    <TouchableRipple
                      key={m.residentId}
                      onPress={() => onSelectMember(residenceKey(m))}
                      accessibilityRole="button"
                      accessibilityLabel={`Xem hồ sơ ${m.residentLabel}`}
                    >
                      <View style={s.memberRow}>
                        <Icon source="account-circle-outline" size={28} color={c.blue} />
                        <Text style={s.grow}>{m.residentLabel}</Text>
                        <Text style={s.muted}>
                          {m.ownerConfirmed
                            ? 'Đã xác nhận'
                            : m.status === 'Completed'
                              ? 'Chờ xác nhận'
                              : residenceStatus[m.status]}
                        </Text>
                      </View>
                    </TouchableRipple>
                  ))}
              </View>
            )}
            <Button icon="information-outline" onPress={() => setDetails(!details)}>
              {details ? 'Ẩn thông tin cư trú' : 'Thông tin cư trú'}
            </Button>
            {details && (
              <View style={s.block}>
                <Text>Ngày bắt đầu cư trú: {displayContractDate(task.residenceFrom)}</Text>
                {task.actualResidenceFrom && (
                  <Text>Ngày cư trú thực tế: {displayContractDate(task.actualResidenceFrom)}</Text>
                )}
                {task.registrationDeadline && (
                  <Text>Hạn đăng ký: {displayContractDate(task.registrationDeadline)}</Text>
                )}
                {task.registrationExpiresOn && (
                  <Text>Hết hạn tạm trú: {displayContractDate(task.registrationExpiresOn)}</Text>
                )}
                {task.ownerConfirmedAt && (
                  <Text>Chủ nhà xác nhận: {formatInstant(task.ownerConfirmedAt)}</Text>
                )}
                {task.accommodationConfirmed && <Text>Chủ nhà đã xác nhận thông tin chỗ ở.</Text>}
                {task.registrationRequired === false && (
                  <Text>Chủ nhà đã ghi nhận không thuộc diện phải đăng ký.</Text>
                )}
              </View>
            )}
          </View>
          <View style={s.guide}>
            <View style={s.row}>
              <Icon source="shield-account-outline" size={24} color={c.blue} />
              <Text variant="titleMedium" style={[s.title, s.grow]}>
                Đăng ký tạm trú qua VNeID
              </Text>
            </View>
            <Text style={s.description}>
              Bạn thực hiện đăng ký tạm trú bên ngoài BHome. Sau khi có kết quả, hãy gửi minh chứng
              cho chủ nhà xác nhận.
            </Text>
            <Button onPress={() => setGuide(true)} style={s.smallButton}>
              Xem hướng dẫn
            </Button>
          </View>
        </View>
        <View style={s.mainColumn}>
          <View style={s.section}>
            <View style={s.sectionHead}>
              <Text variant="titleMedium" style={s.title}>
                Cập nhật kết quả đăng ký
              </Text>
              <Text variant="bodySmall" style={s.muted}>
                {completed
                  ? 'Đã có kết quả'
                  : task.status === 'InProgress'
                    ? 'Đang tiến hành'
                    : 'Chưa bắt đầu'}
              </Text>
            </View>
            {task.status === 'Pending' && (
              <Text variant="bodySmall" style={s.muted}>
                Bắt đầu theo dõi trước; chỉ ghi ngày có kết quả sau khi đã đăng ký bên ngoài.
              </Text>
            )}
            {task.resultAt && <Text>Thời điểm có kết quả: {formatInstant(task.resultAt)}</Text>}
            {task.status === 'InProgress' && (
              <View style={s.block}>
                <RadioButton.Item
                  label="Đang thực hiện đăng ký"
                  value="progress"
                  status={!reportResult ? 'checked' : 'unchecked'}
                  disabled={disabled}
                  onPress={() => setReportResult(false)}
                />
                <RadioButton.Item
                  label="Đã có kết quả đăng ký"
                  value="result"
                  status={reportResult ? 'checked' : 'unchecked'}
                  disabled={disabled}
                  onPress={() => setReportResult(true)}
                />
              </View>
            )}
            {household &&
              membersComplete &&
              reportResult &&
              task.status !== 'Pending' &&
              (!completed || editing) && (
                <View style={s.block}>
                  <Text variant="titleSmall">Thành viên trong minh chứng</Text>
                  <Text style={s.muted}>
                    Đã chọn {selectedMembers.length}/{members.length} thành viên
                  </Text>
                  {members.map((member) => (
                    <View style={s.memberChoice} key={member.residentId}>
                      <Icon source="account-circle-outline" size={28} color={c.blue} />
                      <Checkbox.Item
                        mode="android"
                        key={member.residentId}
                        label={
                          member.residentLabel +
                          (member.residentRole === 'Representative'
                            ? ' · Người đại diện'
                            : ' · Thành viên cùng ở') +
                          (member.ownerConfirmed ? ' · Đã xác nhận' : '')
                        }
                        status={
                          selectedMembers.includes(member.residentId) ? 'checked' : 'unchecked'
                        }
                        style={s.grow}
                        disabled={
                          disabled ||
                          member.residentId === task.residentId ||
                          (!selectedMembers.includes(member.residentId) &&
                            selectedMembers.length >= 5)
                        }
                        onPress={() =>
                          setSelectedMembers((ids) =>
                            ids.includes(member.residentId)
                              ? ids.filter((id) => id !== member.residentId)
                              : [...ids, member.residentId],
                          )
                        }
                      />
                    </View>
                  ))}
                  <Text variant="bodySmall">
                    Chỉ chọn những người có tên trong minh chứng của bạn. Mỗi lần gửi hỗ trợ tối đa
                    5 người và cần chủ nhà xác nhận lại.
                  </Text>
                </View>
              )}
            {(reportResult || completed) && task.status !== 'Pending' && (
              <ResidenceEvidence
                api={api}
                task={task}
                revision={record.revision}
                disabled={disabled || !known || (completed && !editing)}
                reviewRequired={record.review}
                upload={async (bytes) => {
                  const success = await record.mutate(
                    () =>
                      api.upload(
                        task,
                        bytes,
                        selectedMembers.length > 1 ? selectedMembers : undefined,
                      ),
                    'Đã lưu ảnh minh chứng cho các thành viên được chọn.',
                  );
                  if (!success) throw record.error || new Error('Chưa lưu được ảnh minh chứng.');
                  onUpdated();
                  return true;
                }}
                evidence={task.evidence ?? []}
                readOnly={completed && !editing}
                onPendingChange={setPendingPhotos}
              />
            )}
            {!!fieldErrors.evidence && (
              <Text accessibilityRole="alert" style={s.error}>
                {fieldErrors.evidence}
              </Text>
            )}
            {pendingPhotos && (
              <Text style={s.muted}>Tải ảnh đã chọn lên trước khi gửi kết quả.</Text>
            )}
            {completed && !editing && (
              <Button
                compact
                disabled={disabled}
                onPress={() => {
                  setEditing(true);
                  if (task.resultAt) {
                    const local = new Date(Date.parse(task.resultAt) + 7 * 3600000).toISOString();
                    setResultDate(displayContractDate(local.slice(0, 10)));
                    setResultTime(local.slice(11, 16));
                  }
                }}
              >
                Chỉnh sửa kết quả
              </Button>
            )}
            {known && (!completed || editing) && (
              <>
                {task.ownerConfirmed && (
                  <>
                    <Text style={s.error}>Lưu thay đổi sẽ hủy xác nhận Owner hiện tại.</Text>
                    <Checkbox.Item
                      mode="android"
                      label="Tôi đồng ý cập nhật và chờ Owner xác nhận lại"
                      status={resetConfirmed ? 'checked' : 'unchecked'}
                      disabled={disabled}
                      onPress={() => setResetConfirmed(!resetConfirmed)}
                    />
                  </>
                )}
                {task.status !== 'Pending' && (
                  <ContractDateField
                    label="Ngày cư trú thực tế (dd/MM/yyyy)"
                    value={actual}
                    onChange={setActual}
                    disabled={disabled}
                    error={fieldErrors.actual}
                  />
                )}
                {reportResult && task.status !== 'Pending' && (
                  <>
                    <ContractDateField
                      label="Ngày có kết quả (dd/MM/yyyy)"
                      value={resultDate}
                      onChange={setResultDate}
                      disabled={disabled}
                      error={fieldErrors.resultDate}
                    />
                    <TextInput
                      mode="outlined"
                      label="Giờ có kết quả (HH:mm, giờ Việt Nam)"
                      accessibilityLabel="Giờ có kết quả (HH:mm, giờ Việt Nam)"
                      value={resultTime}
                      onChangeText={setResultTime}
                      disabled={disabled}
                      keyboardType="numbers-and-punctuation"
                      placeholder="HH:mm"
                      error={!!fieldErrors.resultTime}
                    />
                    {!!fieldErrors.resultTime && (
                      <Text accessibilityRole="alert" style={s.error}>
                        {fieldErrors.resultTime}
                      </Text>
                    )}
                  </>
                )}
                <Button
                  onPress={() => setAdditional(!additional)}
                  icon={additional ? 'chevron-up' : 'chevron-down'}
                >
                  Thông tin bổ sung
                </Button>
                {additional && task.status !== 'Pending' && (
                  <ContractDateField
                    label="Ngày hết hạn tạm trú (nếu có)"
                    error={fieldErrors.expiresOn}
                    value={expiresOn}
                    onChange={setExpiresOn}
                    disabled={disabled}
                  />
                )}
                {additional && (
                  <TextInput
                    mode="outlined"
                    label="Ghi chú (không bắt buộc)"
                    accessibilityLabel="Ghi chú (không bắt buộc)"
                    value={note}
                    onChangeText={setNote}
                    disabled={disabled}
                    multiline
                    maxLength={1000}
                  />
                )}
                {!!error && (
                  <Text accessibilityRole="alert" style={s.error}>
                    {error}
                  </Text>
                )}
                <Button
                  mode="contained"
                  loading={record.busy}
                  disabled={disabled || pendingPhotos || (task.ownerConfirmed && !resetConfirmed)}
                  onPress={() => void save()}
                  contentStyle={{ minHeight: 46 }}
                >
                  {task.status === 'Pending'
                    ? 'Cập nhật tiến độ'
                    : completed
                      ? 'Lưu kết quả cập nhật'
                      : reportResult
                        ? 'Gửi kết quả cho chủ nhà'
                        : 'Cập nhật tiến độ'}
                </Button>
                {completed && (
                  <Button disabled={record.busy} onPress={() => setEditing(false)}>
                    Hủy chỉnh sửa
                  </Button>
                )}
              </>
            )}
          </View>
        </View>
      </View>
      <Portal>
        <Dialog visible={guide} onDismiss={() => setGuide(false)}>
          <Dialog.Title>Đăng ký tạm trú qua VNeID</Dialog.Title>
          <Dialog.Content>
            <Text style={s.description}>
              Mở ứng dụng VNeID chính thức để đăng ký. BHome chỉ theo dõi kết quả và lưu minh chứng,
              không nộp hồ sơ thay bạn. Sau khi nhận kết quả, tải ảnh minh chứng, nhập đúng ngày và
              giờ có kết quả rồi gửi cho chủ nhà xác nhận. Liên hệ chủ nhà nếu cần xác nhận thông
              tin chỗ ở.
            </Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setGuide(false)}>Đã hiểu</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
      {!!entries.length && (
        <View style={s.history}>
          <Text variant="titleSmall" style={s.title}>
            Lịch sử
          </Text>
          {(history ? entries : entries.slice(0, 3)).map((entry, index) => (
            <View key={index} style={{ gap: 3 }}>
              <Text>{residenceAction[entry.action] ?? 'Cập nhật hồ sơ'}</Text>
              <Text variant="bodySmall" style={s.muted}>
                {formatInstant(entry.occurredAt)}
              </Text>
              {!!entry.note && <HistoryNote note={entry.note} />}
            </View>
          ))}
          {entries.length > 3 && (
            <Button compact onPress={() => setHistory(!history)}>
              {history ? 'Thu gọn' : `Xem tất cả · ${entries.length}`}
            </Button>
          )}
        </View>
      )}
    </KeyboardFormScrollView>
  );
}
function HistoryNote({ note }: { note: string }) {
  const [expanded, setExpanded] = useState(false);
  const long = note.length > 120 || note.split('\n').length > 2;
  return (
    <>
      <Text variant="bodySmall" numberOfLines={long && !expanded ? 2 : undefined}>
        {note}
      </Text>
      {long && (
        <Button compact onPress={() => setExpanded(!expanded)}>
          {expanded ? 'Thu gọn ghi chú' : 'Xem ghi chú'}
        </Button>
      )}
    </>
  );
}
const s = StyleSheet.create({
  page: { gap: 20, paddingBottom: 32, width: '100%', maxWidth: 1120, alignSelf: 'center' },
  layout: { gap: 20 },
  wide: { flexDirection: 'row', alignItems: 'flex-start' },
  sidebar: { gap: 16, minWidth: 0 },
  sidebarWide: { width: '36%' },
  mainColumn: { flex: 1, minWidth: 0, gap: 16 },
  block: { gap: 10 },
  description: { color: c.muted, lineHeight: 22 },
  badge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
  },
  memberRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 8 },
  memberChoice: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 12,
    backgroundColor: c.background,
    borderRadius: 12,
  },
  hero: { padding: 20, gap: 14, borderRadius: 16, backgroundColor: c.white },
  guide: {
    paddingVertical: 12,
    paddingHorizontal: 14,
    gap: 6,
    borderRadius: 16,
    borderColor: c.blue,
    backgroundColor: c.tint,
  },
  section: { gap: 16, padding: 20, borderRadius: 16, backgroundColor: c.white },
  sectionHead: {
    gap: 2,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  history: {
    gap: 10,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  card: {
    padding: 14,
    gap: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.white,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  grow: { flex: 1, minWidth: 0 },
  title: { color: c.primary },
  muted: { color: c.muted },
  error: { color: c.red },
  status: { color: c.primary, fontWeight: '600' },
  smallButton: { alignSelf: 'flex-start', marginLeft: -8 },
});
