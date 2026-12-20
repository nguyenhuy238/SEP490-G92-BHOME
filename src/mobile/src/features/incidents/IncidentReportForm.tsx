import React, { useEffect, useRef, useState } from 'react';
import { UserFeedbackError } from '../../../../../packages/client-core/src/api';
import { useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { Button, Icon, Text, TouchableRipple } from 'react-native-paper';
import { reportColors, reportUi } from './TenantIncidentStyle';
import { colors as c } from '../../theme/theme';
import { useSession } from '../../lib/SessionProvider';
import { useWorkspace } from '../workspace/WorkspaceProvider';
import { useStaffIncidentScope } from '../workspace/useStaffIncidentScope';
import { Action, Box, Heading, ui } from '../../components/WorkspaceKit';
import { ChoiceField, Input } from '../../components/WorkflowControls';
import { QueryState, Pagination } from '../../components/WorkspaceQueryState';
import { IncidentEvidencePicker } from '../../components/IncidentEvidencePicker';
import {
  incidentClient,
  incidentRoot,
  type IncidentPage,
  type ReportingRoom,
  type ReportingAsset,
  type IncidentPhoto,
} from '../../services/incidents';
import { useIncidentMutation, useIncidentQuery } from './useIncidentData';
import { useIncidentDraftGuard } from './useIncidentDraftGuard';
import { TenantIncidentReportForm } from './TenantIncidentReportForm';
import { IncidentDateTimeField, incidentLocalTime } from './IncidentDateTimeField';
import { assetCategoryIcon, assetCategoryText } from './assetCategory';
import { operationalTasks } from '../../services/operationalTasks';
import { moveInInventoryClient } from '../../services/moveInInventory';
import {
  inventoryCanUpdateObservations,
  locationAssetInventoryClient,
} from '../../services/locationAssetInventory';
import { randomUUID } from '../../lib/randomUUID';
import { errorMessage } from '../../lib/api';

const idPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

export function IncidentReportForm() {
  const { session } = useSession();
  const { role } = useWorkspace();
  return role === 'Tenant' ? (
    <TenantIncidentReportForm key={`${session?.userId}:${role}`} />
  ) : (
    <ReportForm key={`${session?.userId}:${role}`} />
  );
}
function ReportForm() {
  const [incidentOccurredAt, setIncidentOccurredAt] = useState(() => incidentLocalTime());
  const [occurrenceCheckedAt, setOccurrenceCheckedAt] = useState(() => Date.now());
  const [allAssets, setAllAssets] = useState(false);
  const { api, session } = useSession();
  const { role, preview, go } = useWorkspace();
  const params = useLocalSearchParams<{
    locationId?: string;
    roomId?: string;
    assetId?: string;
    description?: string;
    inventoryTaskId?: string;
    inventoryItemId?: string;
    locationAssetInventoryItemId?: string;
    inventoryEvidenceIds?: string;
    inventoryCondition?: string;
    inventoryVerifiedQuantity?: string;
    inventoryRecheckIncidentId?: string;
    commonArea?: string;
  }>();
  const fromInventory =
    role === 'Staff' &&
    !!params.inventoryTaskId &&
    idPattern.test(params.inventoryTaskId) &&
    !!params.inventoryItemId &&
    idPattern.test(params.inventoryItemId);
  const fromLocationInventory =
    role === 'Staff' &&
    !!params.inventoryTaskId &&
    idPattern.test(params.inventoryTaskId) &&
    !!params.locationAssetInventoryItemId &&
    idPattern.test(params.locationAssetInventoryItemId) &&
    !!params.locationId &&
    idPattern.test(params.locationId);
  const fromAnyInventory = fromInventory || fromLocationInventory;
  const fromRoomContext =
    role === 'Staff' &&
    !fromAnyInventory &&
    !!params.locationId &&
    idPattern.test(params.locationId) &&
    !!params.roomId &&
    idPattern.test(params.roomId);
  const hasLocationContext = fromAnyInventory || fromRoomContext;
  const initialLocation =
    hasLocationContext && params.locationId && idPattern.test(params.locationId)
      ? params.locationId
      : '';
  const initialRoom =
    hasLocationContext && params.roomId && idPattern.test(params.roomId) ? params.roomId : '';
  const enabled = !preview && !!session && (role === 'Staff' || role === 'Tenant');
  const staff = useStaffIncidentScope(enabled && role === 'Staff', {
    locationId: initialLocation,
    roomId: initialRoom,
    commonArea: fromLocationInventory ? params.commonArea : undefined,
  });
  const [roomPage, setRoomPage] = useState(1),
    [assetPage, setAssetPage] = useState(1);
  const [tenantRoom, setTenantRoom] = useState(''),
    [assetId, setAssetId] = useState(
      hasLocationContext && params.assetId && idPattern.test(params.assetId) ? params.assetId : '',
    );
  const [common, setCommon] = useState(fromLocationInventory && !!params.commonArea),
    [commonArea, setCommonArea] = useState(fromLocationInventory ? (params.commonArea ?? '') : '');
  const [severity, setSeverity] = useState('Normal'),
    [description, setDescription] = useState(
      fromAnyInventory ? (params.description ?? '').slice(0, 8000) : '',
    );
  const [photos, setPhotos] = useState<IncidentPhoto[]>([]);
  const [prefillMessage, setPrefillMessage] = useState(
    fromInventory && params.inventoryEvidenceIds ? 'Đang nạp ảnh từ mục kiểm kê…' : '',
  );
  const [pendingIncidentId, setPendingIncidentId] = useState('');
  const [existingIncidentId, setExistingIncidentId] = useState('');
  const inventoryLinkKey = useRef<{ signature: string; key: string } | null>(null);
  const linkInFlight = useRef(false);
  const [linking, setLinking] = useState(false);
  const [linkError, setLinkError] = useState('');
  const changedScope = useRef(false);
  const mutation = useIncidentMutation({ successMessage: 'Đã gửi báo cáo sự cố thành công' });
  const allowExit = useIncidentDraftGuard(
    enabled &&
      (!!description.trim() ||
        photos.length > 0 ||
        !!pendingIncidentId ||
        !!existingIncidentId.trim() ||
        mutation.busy ||
        linking),
    () => {
      if (pendingIncidentId || mutation.busy || linking) return;
      setDescription('');
      setPhotos([]);
      setExistingIncidentId('');
    },
  );
  useEffect(() => {
    if (!api || !enabled || !fromInventory || !params.inventoryEvidenceIds) return;
    const ids = params.inventoryEvidenceIds
      .split(',')
      .filter((id) => idPattern.test(id))
      .slice(0, 5);
    if (!ids.length) return;
    const controller = new AbortController();
    void (async () => {
      const task = operationalTasks(api);
      const evidence = await task.evidence(params.inventoryTaskId!, controller.signal);
      const selected = evidence.filter(
        (entry) =>
          ids.includes(entry.id) &&
          (entry.contentType === 'image/png' || entry.contentType === 'image/jpeg'),
      );
      const loaded = await Promise.all(
        selected.map(async (entry) => ({
          id: randomUUID(),
          bytes: await task.imageBytes(params.inventoryTaskId!, entry.id, controller.signal),
          contentType: entry.contentType as 'image/png' | 'image/jpeg',
        })),
      );
      if (controller.signal.aborted || changedScope.current) return;
      setPhotos((before) => [...before, ...loaded].slice(0, 5));
      setPrefillMessage(
        loaded.length
          ? `Đã nạp ${loaded.length} ảnh từ kiểm kê.`
          : 'Ảnh kiểm kê chưa khả dụng; bạn có thể chọn ảnh khác.',
      );
    })().catch(() => {
      if (!controller.signal.aborted)
        setPrefillMessage('Không nạp được ảnh kiểm kê. Bạn vẫn có thể thêm ảnh thủ công.');
    });
    return () => controller.abort();
  }, [api, enabled, fromInventory, params.inventoryTaskId, params.inventoryEvidenceIds]);
  const rooms = useIncidentQuery<IncidentPage<ReportingRoom>>(
    enabled && role === 'Tenant'
      ? `${incidentRoot}/reporting-rooms?page=${roomPage}&pageSize=20`
      : null,
  );
  const selected = rooms.data?.items.find((room) => room.roomId === tenantRoom);
  const locationId = role === 'Staff' ? staff.location : selected?.locationId;
  const roomId = common ? null : role === 'Staff' ? staff.area : selected?.roomId;
  const assets = useIncidentQuery<IncidentPage<ReportingAsset>>(
    enabled && role === 'Tenant' && locationId
      ? `${incidentRoot}/reporting-assets?locationId=${locationId}${roomId ? '&roomId=' + roomId : ''}&page=${assetPage}&pageSize=20`
      : null,
  );
  const commonName = commonArea.trim();
  const visibleAssetOptions =
    role === 'Staff'
      ? staff.options
          .filter((item) => (common ? item.commonArea === commonName : item.roomId === roomId))
          .map((item) => ({ id: item.id, label: item.name }))
      : (assets.data?.items ?? [])
          .filter((item) =>
            common ? !item.roomId && item.commonArea === commonName : item.roomId === roomId,
          )
          .map((item) => ({
            id: item.assetId,
            label: `${item.name} · ${assetCategoryText(item.category)}`,
            icon: assetCategoryIcon(item.category),
          }));
  // The assigned room may have more than 100 assets. The item's trusted
  // backend snapshot supplies the exact AssetId even if this page omits it.
  const initialAsset =
    fromAnyInventory &&
    params.assetId &&
    idPattern.test(params.assetId) &&
    locationId === initialLocation &&
    (roomId || '') === initialRoom &&
    (!common || (fromLocationInventory && commonName === params.commonArea))
      ? params.assetId
      : '';
  const assetOptions =
    initialAsset && !visibleAssetOptions.some((item) => item.id === initialAsset)
      ? [{ id: initialAsset, label: 'Tài sản đã ghi nhận trong kiểm kê' }, ...visibleAssetOptions]
      : visibleAssetOptions;
  const selectedAsset = assetOptions.some((item) => item.id === assetId) ? assetId : '';
  const valid =
    !!locationId &&
    (common ? commonName.length > 0 && commonName.length <= 200 : !!roomId) &&
    !!incidentOccurredAt &&
    Date.parse(incidentOccurredAt) <= occurrenceCheckedAt &&
    !!description.trim() &&
    description.trim().length <= 8000;
  function linkKey(input: unknown) {
    const signature = JSON.stringify(input);
    if (inventoryLinkKey.current?.signature !== signature)
      inventoryLinkKey.current = { signature, key: randomUUID() };
    return inventoryLinkKey.current.key;
  }
  async function locationInventoryLink() {
    if (!api) throw new UserFeedbackError('Chưa kết nối máy chủ.');
    const client = locationAssetInventoryClient(api);
    const view = await client.get(params.inventoryTaskId!);
    const item = view.items.find((entry) => entry.id === params.locationAssetInventoryItemId);
    if (
      !item ||
      view.locationId !== locationId ||
      item.roomId !== (roomId || null) ||
      item.commonArea !== (common ? commonName : null) ||
      item.assetId !== (selectedAsset || null)
    )
      throw new UserFeedbackError(
        'Phạm vi sự cố khác mục kiểm kê. Kiểm tra lại trước khi liên kết.',
      );
    const canUpdate =
      inventoryCanUpdateObservations(view) ||
      (item.incidentRecheckRequired === true && view.status === 'InProgress');
    const mayReplace =
      !item.inherited &&
      !!params.inventoryRecheckIncidentId &&
      item.incidentId === params.inventoryRecheckIncidentId &&
      (item.incidentRecheckRequired || item.incidentStatus === 'Resolved');
    const requestedCondition =
      params.inventoryCondition === 'Missing' || params.inventoryCondition === 'Damaged'
        ? params.inventoryCondition
        : null;
    const condition = item.inherited
      ? (item.condition ?? 'Unassessed')
      : (requestedCondition ?? item.condition ?? (item.checked ? 'Intact' : 'Unassessed'));
    const checked = item.inherited ? item.checked : requestedCondition ? true : item.checked;
    const note = item.inherited
      ? item.note
      : (requestedCondition ? description.trim() : item.note?.trim() || description.trim()).slice(
          0,
          2000,
        ) || null;
    let verifiedQuantity: number | undefined;
    if (!item.inherited && params.inventoryVerifiedQuantity != null) {
      if (!Object.prototype.hasOwnProperty.call(item, 'verifiedQuantity'))
        throw new UserFeedbackError(
          'Máy chủ chưa hỗ trợ số lượng kiểm kê thực tế. Hãy cập nhật Backend rồi tải lại; không cần tạo báo cáo mới.',
        );
      verifiedQuantity = /^\d+$/.test(params.inventoryVerifiedQuantity)
        ? Number(params.inventoryVerifiedQuantity)
        : NaN;
      if (
        !Number.isSafeInteger(verifiedQuantity) ||
        verifiedQuantity < 0 ||
        verifiedQuantity > item.quantity ||
        !checked ||
        (condition === 'Missing'
          ? verifiedQuantity >= item.quantity
          : condition !== 'Damaged' || verifiedQuantity === 0)
      )
        throw new UserFeedbackError(
          'Số lượng thực tế không còn phù hợp với mục kiểm kê. Hãy kiểm tra lại.',
        );
    } else if (
      !item.inherited &&
      item.checked &&
      item.condition === condition &&
      item.verifiedQuantity != null &&
      (condition === 'Missing' || condition === 'Damaged')
    ) {
      verifiedQuantity = item.verifiedQuantity;
    }
    return {
      client,
      view,
      item,
      canUpdate,
      mayReplace,
      input: {
        version: view.version,
        checked,
        condition,
        note,
        ...(verifiedQuantity === undefined ? {} : { verifiedQuantity }),
      },
    };
  }
  async function linkInventoryIncident(incidentId: string) {
    if (!api || !fromAnyInventory || linkInFlight.current) return;
    linkInFlight.current = true;
    setLinking(true);
    setLinkError('');
    try {
      if (fromLocationInventory) {
        const { client, item, input, canUpdate, mayReplace } = await locationInventoryLink();
        if (params.inventoryRecheckIncidentId === incidentId)
          throw new UserFeedbackError(
            'Hãy liên kết báo cáo sự cố mới, không dùng lại sự cố đã giải quyết.',
          );
        if (item.incidentId && item.incidentId !== incidentId && !mayReplace)
          throw new UserFeedbackError('Mục này đã liên kết với báo cáo sự cố khác.');
        if (item.incidentId !== incidentId) {
          if (!canUpdate)
            throw new UserFeedbackError(
              'Owner đã duyệt hoặc công việc đã khóa. Không thể thay đổi mục kiểm kê.',
            );
          const command = { ...input, incidentId };
          await client.updateItem(params.inventoryTaskId!, item.id, command, linkKey(command));
        }
        inventoryLinkKey.current = null;
        allowExit();
        go('task-detail', { taskId: params.inventoryTaskId! });
        return;
      }
      const client = moveInInventoryClient(api);
      const view = await client.get(params.inventoryTaskId!);
      const item = view.items.find((entry) => entry.id === params.inventoryItemId);
      if (
        !item ||
        view.locationId !== locationId ||
        view.roomId !== roomId ||
        (item.assetId && item.assetId !== selectedAsset)
      )
        throw new UserFeedbackError(
          'Phạm vi phòng hoặc tài sản đã thay đổi. Kiểm tra lại mục kiểm kê trước khi liên kết.',
        );
      if (!item.condition || item.condition === 'Good' || item.actualQuantity === null)
        throw new UserFeedbackError('Mục kiểm kê chưa lưu tình trạng thiếu hoặc hư hỏng.');
      if (item.incidentId && item.incidentId !== incidentId)
        throw new UserFeedbackError('Mục này đã được liên kết với báo cáo sự cố khác.');
      if (!item.incidentId) {
        const command = {
          version: view.version,
          actualQuantity: item.actualQuantity,
          condition: item.condition,
          notes: item.notes ?? '',
          evidenceIds: item.evidenceIds ?? [],
          incidentId,
        };
        await client.saveItem(params.inventoryTaskId!, item.id, command, linkKey(command));
      }
      inventoryLinkKey.current = null;
      allowExit();
      go('move-in-inventory', { taskId: params.inventoryTaskId! });
    } catch (failure) {
      setLinkError(errorMessage(failure));
    } finally {
      linkInFlight.current = false;
      setLinking(false);
    }
  }
  async function submit() {
    if (
      !api ||
      !enabled ||
      !valid ||
      mutation.busy ||
      linking ||
      pendingIncidentId ||
      existingIncidentId.trim() ||
      linkInFlight.current
    )
      return;
    const input = {
      locationId: locationId!,
      roomId: roomId || null,
      commonArea: common ? commonName : null,
      assetId: selectedAsset || null,
      severity: severity as 'Normal' | 'Emergency',
      description: description.trim(),
      incidentOccurredAt,
    };
    const result = await mutation.run(
      JSON.stringify([input, photos.map((p) => p.id)]),
      async (key, signal, progress) => {
        if (fromLocationInventory) {
          const { item, canUpdate, mayReplace } = await locationInventoryLink();
          if (!canUpdate)
            throw new UserFeedbackError(
              'Owner đã duyệt hoặc công việc đã khóa. Không thể thay đổi mục kiểm kê.',
            );
          if (item.incidentId && !mayReplace)
            throw new UserFeedbackError(
              'Mục kiểm kê đã có báo cáo liên kết. Hãy quay lại công việc.',
            );
          if (params.inventoryRecheckIncidentId && !mayReplace)
            throw new UserFeedbackError('Mục kiểm kê lại đã thay đổi. Hãy quay lại công việc.');
        }
        progress('Đang gửi báo cáo và ảnh minh chứng…');
        return incidentClient(api).submit(input, photos, key('submit'), signal);
      },
    );
    if (result) {
      setPhotos([]);
      if (fromAnyInventory) {
        setPendingIncidentId(result.incidentId);
        await linkInventoryIncident(result.incidentId);
      } else {
        allowExit();
        setDescription('');
        go('incident-detail', { incidentId: result.incidentId });
      }
    }
  }
  return (
    <>
      <Heading
        title={fromLocationInventory ? 'Báo vấn đề khi kiểm kê' : 'Báo cáo sự cố'}
        detail={
          fromLocationInventory
            ? 'Thông tin tài sản đã được điền sẵn'
            : fromRoomContext
              ? 'Thông tin phòng đã được điền sẵn'
              : 'Mô tả vấn đề để chủ cơ sở tiếp nhận và phân công xử lý'
        }
      />
      {fromAnyInventory && (
        <Box>
          <Text>
            Cơ sở, phòng và tài sản đã được điền sẵn. Sau khi gửi, báo cáo sẽ tự liên kết với đúng
            mục kiểm kê để bạn không phải nhập lại thông tin.
          </Text>
          {!!prefillMessage && <Text style={ui.muted}>{prefillMessage}</Text>}
        </Box>
      )}
      {!enabled && (
        <Box>
          <Text>
            Đăng nhập Staff hoặc Tenant để gửi báo cáo thật. Chế độ xem trước không gửi dữ liệu.
          </Text>
        </Box>
      )}
      <Box>
        <Text accessibilityRole="header" style={reportUi.heading}>
          1. Vị trí
        </Text>
        {role === 'Staff' ? (
          <>
            <QueryState {...staff.locations} />
            <Text variant="labelMedium">
              Cơ sở đang làm việc:{' '}
              {staff.locations.data?.find((location) => location.id === staff.location)?.label ??
                'Chưa có cơ sở được phân công'}
            </Text>
            <Text style={reportUi.label}>Vị trí xảy ra</Text>
            <View style={reportUi.row}>
              {([false, true] as const).map((value) => (
                <TouchableRipple
                  key={String(value)}
                  style={[reportUi.option, common === value && reportUi.selected]}
                  disabled={mutation.busy || fromAnyInventory}
                  accessibilityRole="radio"
                  accessibilityLabel={value ? 'Khu vực chung' : 'Trong phòng'}
                  accessibilityState={{ checked: common === value }}
                  onPress={() => {
                    changedScope.current = true;
                    setCommon(value);
                    setAssetId('');
                    if (role === 'Staff') staff.selectArea(value ? 'common' : '');
                  }}
                >
                  <View style={reportUi.optionBody}>
                    <Text style={reportUi.label}>{value ? 'Khu vực chung' : 'Trong phòng'}</Text>
                  </View>
                </TouchableRipple>
              ))}
            </View>
            {staff.location && !common && <QueryState {...staff.rooms} />}
            {!common && (
              <ChoiceField
                label="Phòng"
                searchable
                placeholder="Chọn phòng cần báo cáo"
                value={common ? '' : staff.area}
                options={staff.rooms.data ?? []}
                disabled={common || mutation.busy || !enabled || fromAnyInventory}
                onChange={(id) => {
                  changedScope.current = true;
                  staff.selectArea(id);
                  setAssetId('');
                }}
              />
            )}
          </>
        ) : (
          <>
            <QueryState {...rooms} />
            <ChoiceField
              label="Phòng / cơ sở của bạn"
              value={tenantRoom}
              options={(rooms.data?.items ?? []).map((room) => ({
                id: room.roomId,
                label: `Phòng ${room.roomNumber} · ${room.locationName}`,
              }))}
              disabled={mutation.busy || !enabled}
              onChange={(id) => {
                setTenantRoom(id);
                setAssetId('');
                setAssetPage(1);
                setPhotos([]);
              }}
            />
            {rooms.data && rooms.data.totalCount > 20 && (
              <Pagination
                page={roomPage}
                total={rooms.data.totalCount}
                loading={mutation.busy || rooms.loading}
                onChange={(page) => {
                  setRoomPage(page);
                  setTenantRoom('');
                  setAssetId('');
                }}
              />
            )}
          </>
        )}
        {common && (
          <Input
            label="Tên khu vực chung"
            value={commonArea}
            onChange={(value) => {
              setCommonArea(value);
              setAssetId('');
            }}
            disabled={mutation.busy || fromAnyInventory}
          />
        )}
        {!!locationId && (common ? !!commonName : !!roomId) && (
          <>
            <QueryState {...(role === 'Staff' ? staff.assets : assets)} />
            <Text style={reportUi.label}>
              Tài sản liên quan <Text style={reportUi.helper}>(tùy chọn)</Text>
            </Text>
            {assetOptions.length === 0 && (
              <Text style={reportUi.helper}>Chưa có tài sản ghi nhận ở vị trí này.</Text>
            )}
            <View
              accessibilityRole="radiogroup"
              accessibilityLabel="Tài sản liên quan (tùy chọn)"
              style={{ gap: 8 }}
            >
              {(allAssets || assetOptions.length <= 6
                ? assetOptions
                : assetOptions.filter((item, index) => index < 6 || item.id === selectedAsset)
              ).map((item) => {
                const [name, ...rest] = item.label.split(' · ');
                const on = item.id === selectedAsset;
                return (
                  <TouchableRipple
                    key={item.id}
                    accessibilityRole="radio"
                    accessibilityLabel={item.label}
                    accessibilityState={{ checked: on }}
                    disabled={mutation.busy || fromAnyInventory}
                    borderless
                    style={[reportUi.lookupCard, on && reportUi.lookupCardOn]}
                    onPress={() => setAssetId(on ? '' : item.id)}
                  >
                    <View style={reportUi.lookupCardBody}>
                      <View style={[reportUi.lookupIcon, on && { backgroundColor: c.white }]}>
                        <Icon
                          source={
                            'icon' in item && typeof item.icon === 'string'
                              ? item.icon
                              : 'package-variant-closed'
                          }
                          size={20}
                          color={c.blue}
                        />
                      </View>
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text style={reportUi.lookupName}>{name}</Text>
                        {rest.length > 0 && <Text style={reportUi.helper}>{rest.join(' · ')}</Text>}
                      </View>
                      <Icon
                        source={on ? 'check-circle' : 'circle-outline'}
                        size={22}
                        color={on ? c.blue : c.border}
                      />
                    </View>
                  </TouchableRipple>
                );
              })}
            </View>
            {!allAssets && assetOptions.length > 6 && (
              <Button compact disabled={mutation.busy} onPress={() => setAllAssets(true)}>
                Xem tất cả {assetOptions.length} tài sản
              </Button>
            )}
            {role === 'Tenant' && assets.data && assets.data.totalCount > 20 && (
              <Pagination
                page={assetPage}
                total={assets.data.totalCount}
                loading={assets.loading || mutation.busy}
                onChange={(page) => {
                  setAssetPage(page);
                  setAssetId('');
                }}
              />
            )}
            {role === 'Staff' && staff.assets.data && staff.assets.data.totalCount > 100 && (
              <Pagination
                page={staff.page}
                total={staff.assets.data.totalCount}
                pageSize={100}
                loading={staff.assets.loading || mutation.busy}
                onChange={(page) => {
                  staff.selectPage(page);
                  setAssetId('');
                }}
              />
            )}
          </>
        )}
      </Box>
      <Box>
        <Text accessibilityRole="header" style={reportUi.heading}>
          2. Mức độ và nội dung
        </Text>
        <Text style={reportUi.label}>Mức độ</Text>
        <View style={reportUi.severityRow}>
          {(['Normal', 'Emergency'] as const).map((value) => (
            <TouchableRipple
              key={value}
              disabled={mutation.busy || linking || !!pendingIncidentId}
              style={[
                reportUi.option,
                severity === value && (value === 'Emergency' ? reportUi.urgent : reportUi.normal),
              ]}
              accessibilityRole="radio"
              accessibilityState={{ checked: severity === value }}
              onPress={() => setSeverity(value)}
            >
              <View style={reportUi.optionBody}>
                <View style={[reportUi.row, { flexWrap: 'nowrap', alignItems: 'flex-start' }]}>
                  <Icon
                    source={value === 'Normal' ? 'information-outline' : 'alert-outline'}
                    size={22}
                    color={value === 'Normal' ? reportColors.green : reportColors.red}
                  />
                  <Text
                    style={[
                      reportUi.label,
                      reportUi.grow,
                      {
                        fontSize: 15,
                        fontWeight: '700',
                        color: value === 'Normal' ? reportColors.green : reportColors.red,
                      },
                    ]}
                  >
                    {value === 'Normal' ? 'Thông thường' : 'Khẩn cấp'}
                  </Text>
                </View>
                <Text style={reportUi.helper}>
                  {value === 'Normal' ? 'Không nguy hiểm' : 'Cần hỗ trợ ngay'}
                </Text>
              </View>
            </TouchableRipple>
          ))}
        </View>
        {severity === 'Emergency' && (
          <Text style={ui.red}>⚠ Rời khỏi chỗ nguy hiểm, báo chủ cơ sở ngay.</Text>
        )}
        <IncidentDateTimeField
          label="Thời điểm xảy ra sự cố"
          value={incidentOccurredAt}
          onChange={(value) => {
            setIncidentOccurredAt(value);
            setOccurrenceCheckedAt(Date.now());
          }}
          disabled={mutation.busy || linking || !!pendingIncidentId}
        />
        {(!incidentOccurredAt || Date.parse(incidentOccurredAt) > occurrenceCheckedAt) && (
          <Text style={ui.red}>Chọn thời điểm xảy ra không nằm trong tương lai.</Text>
        )}
        <Text style={reportUi.label}>Mô tả sự cố</Text>
        <Input
          placeholder="VD: Bình nóng lạnh không nóng"
          label="Mô tả sự cố"
          value={description}
          onChange={setDescription}
          multiline
          disabled={mutation.busy}
        />
        <Text style={[reportUi.helper, { textAlign: 'right' }]}>
          {description.length.toLocaleString('vi-VN')} / 8.000 ký tự
        </Text>
      </Box>
      <Box>
        <Text accessibilityRole="header" style={reportUi.heading}>
          3. Ảnh hiện trường (tùy chọn)
        </Text>
        <IncidentEvidencePicker
          value={photos}
          onChange={setPhotos}
          disabled={mutation.busy || !enabled}
        />
      </Box>
      {enabled && !valid && !pendingIncidentId && (
        <Text
          accessibilityRole="status"
          style={{
            color: c.amber,
            backgroundColor: c.amberSoft,
            borderRadius: 10,
            padding: 10,
            fontWeight: '600',
          }}
        >
          {!locationId
            ? 'Chưa xác định được cơ sở được phân công.'
            : common
              ? !commonName || commonName.length > 200
                ? 'Nhập tên khu vực chung (tối đa 200 ký tự).'
                : 'Nhập mô tả sự cố (tối đa 8.000 ký tự).'
              : !roomId
                ? 'Chọn phòng xảy ra sự cố.'
                : 'Nhập mô tả sự cố (tối đa 8.000 ký tự).'}
        </Text>
      )}
      <Action
        icon="send-outline"
        minHeight={48}
        loading={mutation.busy}
        disabled={
          !enabled ||
          !valid ||
          mutation.busy ||
          linking ||
          !!pendingIncidentId ||
          !!existingIncidentId.trim()
        }
        onPress={() => void submit()}
      >
        {mutation.busy ? 'Đang gửi báo cáo…' : 'Gửi báo cáo sự cố'}
      </Action>
      {fromLocationInventory && !pendingIncidentId && (
        <Box>
          <Text style={ui.muted}>
            Đã gửi báo cáo trước đó? Dùng mã báo cáo để liên kết, không gửi lại.
          </Text>
          <Input
            label="Mã báo cáo đã gửi"
            value={existingIncidentId}
            onChange={setExistingIncidentId}
            disabled={mutation.busy || linking}
          />
          <Action
            secondary
            disabled={
              !enabled || mutation.busy || linking || !idPattern.test(existingIncidentId.trim())
            }
            onPress={() => void linkInventoryIncident(existingIncidentId.trim())}
          >
            Liên kết báo cáo đã gửi
          </Action>
          {!!linkError && (
            <Text accessibilityRole="alert" style={ui.red}>
              {linkError}
            </Text>
          )}
        </Box>
      )}
      {!!pendingIncidentId && fromAnyInventory && (
        <Box>
          <Text style={ui.green}>Báo cáo sự cố đã được tạo. Mã: {pendingIncidentId}</Text>
          <Text style={ui.muted}>Cần liên kết báo cáo với mục kiểm kê để hoàn tất công việc.</Text>
          <Action disabled={linking} onPress={() => void linkInventoryIncident(pendingIncidentId)}>
            {linking ? 'Đang liên kết…' : 'Liên kết báo cáo với kiểm kê'}
          </Action>
          {!!linkError && (
            <Text accessibilityRole="alert" style={ui.red}>
              {linkError}
            </Text>
          )}
        </Box>
      )}
      {!!mutation.progress && <Text accessibilityRole="status">{mutation.progress}</Text>}
      {!!mutation.error && (
        <Text accessibilityRole="alert" style={ui.red}>
          {mutation.error}
          {'\n'}Nội dung và ảnh vẫn được giữ. Hãy thử lại báo cáo này thay vì tạo báo cáo khác.
        </Text>
      )}
      <Action
        secondary
        disabled={mutation.busy}
        onPress={() => go(role === 'Tenant' ? 'tenant-requests' : 'staff-incidents')}
      >
        Xem báo cáo đã gửi
      </Action>
    </>
  );
}
