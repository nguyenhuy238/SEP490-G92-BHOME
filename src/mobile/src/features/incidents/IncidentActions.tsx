import React, { useRef, useState } from 'react';
import { UserFeedbackError } from '../../../../../packages/client-core/src/api';
import { Button, Checkbox, Dialog, Portal, Text } from 'react-native-paper';
import { Action, Box, Heading, ui } from '../../components/WorkspaceKit';
import { ChoiceField, Input } from '../../components/WorkflowControls';
import { QueryState, Pagination } from '../../components/WorkspaceQueryState';
import { IncidentEvidencePicker } from '../../components/IncidentEvidencePicker';
import { OwnerWebNotice } from '../../components/OwnerWebNotice';
import { IncidentLookupDialog } from './IncidentLookupDialog';
import { useSession } from '../../lib/SessionProvider';
import { businessToday } from '../../../../../packages/client-core/src/contracts';
import { useIncidentMutation, useIncidentQuery } from './useIncidentData';
import {
  incidentClient,
  workActions,
  incidentRoot,
  type Incident,
  type WorkOrder,
  type IncidentPhoto,
  type EvidenceKind,
  type IncidentCommands,
  type WorkCommands,
  type EmergencyAction,
  type ReportingAsset,
} from '../../services/incidents';

const names: Record<string, string> = {
  reject: 'Từ chối báo cáo',
  duplicate: 'Đánh dấu báo cáo trùng',
  cancel: 'Hủy',
  revoke: 'Hủy công việc',
  resolve: 'Đóng sự cố',
  'work-orders': 'Giao lệnh sửa chữa',
  'direct-completion': 'Xử lý trực tiếp và hoàn tất',
  acknowledge: 'Tiếp nhận khẩn cấp',
  'emergency-actions': 'Ghi hành động khẩn cấp',
  'emergency-response/submit': 'Gửi kết quả ứng phó khẩn cấp',
  reassign: 'Đổi nhân viên',
  proposal: 'Gửi phương án sửa chữa',
  'plan-decision': 'Quyết định phương án',
  start: 'Bắt đầu sửa chữa',
  progress: 'Cập nhật tiến độ',
  blocker: 'Báo vướng mắc',
  submit: 'Gửi kết quả nghiệm thu',
  verify: 'Nghiệm thu hoàn thành',
  rework: 'Yêu cầu làm lại',
  'cost-decision': 'Quyết định chi phí khẩn cấp',
  'report-photo': 'Bổ sung ảnh báo cáo',
  'fast-repair-start': 'Thực hiện sửa nhanh 0 VND',
  'fast-repair-fallback': 'Dừng thực hiện và xin duyệt phương án',
  'asset-proposal': 'Đề xuất tài sản liên quan',
  'asset-decision': 'Xác nhận tài sản liên quan',
};
export function incidentActions(report: Incident, role: string): string[] {
  if (!['Submitted', 'InProgress'].includes(report.status)) return [];
  if (role === 'Owner')
    return [
      'work-orders',
      'direct-completion',
      'resolve',
      'reject',
      'duplicate',
      'cancel',
      ...(report.severity === 'Emergency' ? ['emergency-actions'] : []),
    ];
  if (role === 'Staff')
    if (report.severity === 'Emergency') {
      // Legacy Emergency records (null response state) remain on the original
      // emergency-action workflow and must not be promoted by the mobile UI.
      if (report.emergencyResponseStatus == null)
        return report.acknowledgedAt ? ['emergency-actions'] : ['acknowledge'];
      const state = report.emergencyResponseStatus;
      if (state === 'AwaitingAcknowledgement') return ['acknowledge'];
      if (state === 'Responding' || state === 'ReworkRequired')
        return ['emergency-response/submit', 'emergency-actions'];
      return [];
    }
  if (role === 'Staff') return [];
  return role === 'Tenant' && report.status === 'Submitted' && !report.type
    ? ['cancel', 'report-photo']
    : [];
}
function integer(value: string, label: string, required = true): number | null {
  if (!value.trim() && !required) return null;
  if (!/^\d+$/.test(value.trim()) || !Number.isSafeInteger(Number(value)))
    throw new UserFeedbackError(`${label} phải là số nguyên không âm trong giới hạn nhập liệu.`);
  return Number(value);
}
export function targetDate(value: string) {
  const match = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) throw new UserFeedbackError('Nhập hạn hoàn thành theo dd/MM/yyyy HH:mm.');
  const [, day, month, year, hour, minute] = match;
  const text = `${year}-${month}-${day}T${hour}:${minute}:00+07:00`;
  const parsed = new Date(text);
  if (
    +hour > 23 ||
    +minute > 59 ||
    +month < 1 ||
    +month > 12 ||
    +day < 1 ||
    new Date(Date.UTC(+year, +month - 1, +day)).getUTCDate() !== +day ||
    !Number.isFinite(parsed.getTime()) ||
    parsed.getTime() <= Date.now()
  )
    throw new UserFeedbackError('Hạn hoàn thành phải là ngày giờ hợp lệ trong tương lai.');
  return text;
}
interface Assignment {
  id: string;
  staffUserId: string;
  startDate: string;
  endDate: string;
}

export function IncidentActionPanel({
  report: sourceReport,
  work,
  role,
  emergencyActions = [],
  actionGroup,
}: {
  report?: Incident;
  work?: WorkOrder;
  role: string;
  emergencyActions?: EmergencyAction[];
  actionGroup?: 'proposal' | 'execution';
}) {
  const { api, session } = useSession();
  const report = sourceReport ?? work!;
  const available =
    role === 'Owner'
      ? work
        ? workActions(work, role, session?.userId ?? '').filter((action) =>
            ['plan-decision', 'verify', 'rework', 'asset-decision'].includes(action),
          )
        : []
      : work
        ? workActions(work, role, session?.userId ?? '')
        : sourceReport
          ? incidentActions(sourceReport, role)
          : [];
  const allowed = available.filter(
    (id) =>
      (id !== 'fast-repair-start' ||
        !sourceReport ||
        (!!sourceReport.type && !!sourceReport.category)) &&
      (!actionGroup ||
        (actionGroup === 'proposal') === ['proposal', 'fast-repair-start'].includes(id)),
  );
  const [action, setAction] = useState(''),
    [values, setValues] = useState<Record<string, string>>({});
  const [showMore, setShowMore] = useState(false);
  const [photos, setPhotos] = useState<IncidentPhoto[]>([]),
    [confirmed, setConfirmed] = useState(false);
  const [confirmDecision, setConfirmDecision] = useState(false);
  const [assetPicker, setAssetPicker] = useState(false);
  const [assetLabel, setAssetLabel] = useState('');
  const mutation = useIncidentMutation();
  const policy = useIncidentQuery<{ version: number; activeCategories: string[] }>(
    action === 'fast-repair-start' || allowed.includes('fast-repair-start')
      ? '/api/v1/work-orders/fast-repair-policy'
      : null,
  );
  const actions: string[] = allowed.filter(
    (id) =>
      id !== 'fast-repair-start' ||
      (policy.data?.activeCategories.length ?? 0) > 0 ||
      action === id,
  );
  const [originalPage, setOriginalPage] = useState(1);
  // Snapshot a report version after this form's own uploads, then retain it on ambiguous retries.
  const versions = useRef(new Map<string, number>());
  const assignment = role === 'Owner' && action === 'reassign';
  const assignments = useIncidentQuery<Assignment[]>(
    assignment ? `/api/v1/staff-location-assignments?locationId=${report.locationId}` : null,
  );
  const staff = useIncidentQuery<{ id: string; label: string }[]>(
    assignment ? '/api/v1/capture/staff' : null,
  );
  const today = businessToday();
  const staffChoices = (staff.data ?? []).filter((s) =>
    assignments.data?.some(
      (a) => a.staffUserId === s.id && a.startDate <= today && a.endDate >= today,
    ),
  );
  const set = (key: string, value: string) => {
    setValues((previous) => ({ ...previous, [key]: value }));
    setConfirmed(false);
  };
  const field = (key: string, label: string, numeric = false, multiline = false) => (
    <Input
      key={key}
      label={label}
      value={values[key] ?? ''}
      onChange={(value) => set(key, value)}
      numeric={numeric && key !== 'cost'}
      money={key === 'cost'}
      multiline={multiline}
      disabled={mutation.busy}
    />
  );
  const needsPhotos = [
    'proposal',
    'progress',
    'blocker',
    'submit',
    'direct-completion',
    'emergency-actions',
    'emergency-response/submit',
    'report-photo',
  ].includes(action);
  const assetOutcome =
    !!(work?.assetId ?? report.assetId) &&
    ['verify', 'direct-completion', ...(work ? ['cancel'] : [])].includes(action);
  async function execute() {
    if (!api || !action || !actions.includes(action) || !confirmed) return;
    const signature = JSON.stringify([
      report.id,
      work?.id,
      report.version,
      work?.version,
      action,
      values,
      photos.map((p) => p.id),
    ]);
    await mutation.run(signature, async (key, signal, progress) => {
      const client = incidentClient(api);
      const required = (name: string, label: string, max = 8000) => {
        const value = values[name]?.trim() ?? '';
        if (!value || value.length > max)
          throw new UserFeedbackError(`${label}: cần nhập nội dung, tối đa ${max} ký tự.`);
        return value;
      };
      const evidenceIds: string[] = [];
      const kind: EvidenceKind =
        action === 'proposal'
          ? 'Inspection'
          : action === 'direct-completion'
            ? 'Direct'
            : action === 'emergency-actions'
              ? 'EmergencyAction'
              : action === 'emergency-response/submit'
                ? 'EmergencyResponse'
                : action === 'report-photo'
                  ? 'Report'
                  : 'Completion';
      // Validate all scalar inputs BEFORE any evidence upload.
      let input:
        | IncidentCommands[keyof IncidentCommands]
        | WorkCommands[keyof WorkCommands]
        | { version: number; approve: boolean; reason: string };
      const version = work?.version ?? report.version;
      const outcome = {
        assetCondition: assetOutcome
          ? required('assetCondition', 'Hiện trạng tài sản', 1000)
          : null,
        assetStatus: assetOutcome ? Number(required('assetStatus', 'Chọn trạng thái tài sản')) : 0,
      };
      switch (action) {
        case 'fast-repair-start':
          input = {
            version,
            category: required('fastCategory', 'Nhóm sửa nhanh'),
            inspectionResult: required('inspection', 'Kết quả kiểm tra'),
            solution: required('solution', 'Cách xử lý'),
            estimatedMinutes: integer(required('minutes', 'Thời gian dự kiến'), 'Thời gian')!,
            estimatedCost: 0,
            usesMaterials: false,
          };
          break;
        case 'fast-repair-fallback':
          input = { version, note: required('note', 'Lý do cần phương án thông thường') };
          break;
        case 'asset-proposal':
          input = {
            version,
            assetId: values.assetId?.trim() || null,
            name: values.assetId?.trim() ? null : required('assetName', 'Tên tài sản', 200),
            category: values.assetId?.trim()
              ? null
              : required('assetCategory', 'Loại tài sản', 100),
            condition: values.assetId?.trim()
              ? null
              : required('assetCondition', 'Hiện trạng', 1000),
            reason: required('reason', 'Lý do đề xuất', 2000),
          };
          break;
        case 'asset-decision':
          if (!['true', 'false'].includes(values.approve))
            throw new UserFeedbackError('Chọn xác nhận hoặc từ chối.');
          input = {
            version,
            approve: values.approve === 'true',
            reason: required('reason', 'Lý do', 2000),
          };
          break;
        case 'work-orders':
          input = {
            version,
            description: values.description?.trim() || sourceReport?.description,
            expectedOutcome: required('expectedOutcome', 'Kết quả yêu cầu', 4000),
            targetCompletionAt: targetDate(required('target', 'Hạn hoàn thành')),
          };
          break;
        case 'reassign':
          input = {
            version,
            staffId: required('staffId', 'Nhân viên'),
            reason: required('reason', 'Lý do', 2000),
          };
          break;
        case 'revoke':
          input = { version, reason: required('reason', 'Lý do', 2000) };
          break;
        case 'proposal': {
          const minutes = integer(required('minutes', 'Thời gian dự kiến'), 'Thời gian dự kiến')!;
          if (minutes < 1 || minutes > 2147483647)
            throw new UserFeedbackError(
              'Thời gian dự kiến phải từ 1 phút và trong giới hạn số nguyên.',
            );
          input = {
            version,
            inspectionResult: required('inspection', 'Kết quả kiểm tra'),
            solution: required('solution', 'Phương án'),
            estimatedMinutes: minutes,
            estimatedCost: integer(values.cost ?? '', 'Chi phí dự kiến', false),
            evidenceIds,
            ...(values.materials === 'true' ? { usesMaterials: true } : {}),
          };
          break;
        }
        case 'plan-decision':
          required('approve', 'Chọn quyết định');
          input = {
            version,
            approve: values.approve === 'true',
            reason:
              values.approve === 'false'
                ? required('reason', 'Lý do', 2000)
                : values.reason?.trim() || null,
            vendor: values.vendor?.trim() || null,
          };
          break;
        case 'verify': {
          const actualCost = integer(required('cost', 'Chi phí thực tế'), 'Chi phí thực tế')!;
          const limit =
            work?.assignmentMode === 'DirectExecution'
              ? (work.directCostLimit ?? 0)
              : (work?.estimatedCost ?? 0);
          if (actualCost > limit)
            throw new UserFeedbackError(
              'Chi phí thực tế không được vượt mức đã duyệt. Hãy yêu cầu làm lại nếu cần điều chỉnh hạn mức.',
            );
          input = {
            version,
            actualCost,
            result: required('result', 'Kết quả nghiệm thu'),
            costVarianceReason:
              work?.assignmentMode !== 'DirectExecution' && work?.estimatedCost !== actualCost
                ? required('variance', 'Lý do chênh lệch chi phí', 2000)
                : values.variance?.trim() || null,
            ...outcome,
          };
          break;
        }
        case 'direct-completion':
          if (!photos.length) throw new UserFeedbackError('Cần ít nhất một ảnh kết quả.');
          input = {
            version,
            actualCost: integer(required('cost', 'Chi phí thực tế'), 'Chi phí thực tế')!,
            result: required('result', 'Kết quả xử lý'),
            evidenceIds,
            ...outcome,
          };
          break;
        case 'emergency-actions': {
          if (!photos.length)
            throw new UserFeedbackError('Cần ít nhất một ảnh ghi nhận tình huống khẩn cấp.');
          const cost = integer(values.cost ?? '', 'Chi phí đề nghị', false);
          input = {
            version,
            note: required('note', 'Hành động đã thực hiện'),
            evidenceIds,
            requestedCost: cost,
          };
          break;
        }
        case 'emergency-response/submit': {
          if (!photos.length)
            throw new UserFeedbackError('Cần ít nhất một ảnh minh chứng kết quả ứng phó khẩn cấp.');
          const safetyStatus = required('safetyStatus', 'Tình trạng an toàn') as
            'Safe' | 'TemporarilyContained' | 'Uncontrolled';
          const remainingRisk = values.remainingRisk?.trim() || null;
          if (safetyStatus !== 'Safe' && !remainingRisk)
            throw new UserFeedbackError(
              'Cần mô tả nguy cơ còn tồn tại khi khu vực chưa an toàn hoàn toàn.',
            );
          if (values.repairRequired !== 'true' && values.repairRequired !== 'false')
            throw new UserFeedbackError('Chọn rõ có cần sửa chữa sau ứng phó hay không.');
          input = {
            version,
            result: required('result', 'Kết quả ứng phó', 4000),
            safetyStatus,
            remainingRisk,
            repairRequired: values.repairRequired === 'true',
            evidenceIds,
          };
          break;
        }
        case 'cost-decision':
          required('entryId', 'Khoản chi phí');
          required('approve', 'Chọn quyết định');
          input = {
            version,
            approve: values.approve === 'true',
            reason: required('reason', 'Lý do', 2000),
          };
          break;
        case 'start':
        case 'acknowledge':
          input = { version };
          break;
        case 'progress':
        case 'blocker':
        case 'submit':
          if (action === 'submit' && !photos.length)
            throw new UserFeedbackError('Cần ít nhất một ảnh kết quả cho lần gửi nghiệm thu này.');
          input = { version, note: required('note', 'Nội dung cập nhật'), evidenceIds };
          break;
        case 'rework': {
          const reason = required('reason', 'Lý do yêu cầu làm lại', 2000);
          if (reason.length < 10)
            throw new UserFeedbackError('Lý do yêu cầu làm lại cần ít nhất 10 ký tự.');
          input = {
            version,
            reason,
            description: required('description', 'Nội dung công việc'),
            expectedOutcome: required('expectedOutcome', 'Kết quả cần đạt', 4000),
            targetCompletionAt: targetDate(required('target', 'Hạn hoàn thành')),
            maxCost: integer(required('cost', 'Chi phí tối đa'), 'Chi phí tối đa')!,
          };
          break;
        }
        case 'report-photo':
          if (!photos.length) throw new UserFeedbackError('Chọn ảnh báo cáo.');
          input = { version };
          break;
        default:
          input = {
            version,
            reason: required('reason', 'Lý do', 2000),
            ...(action === 'duplicate'
              ? { duplicateOfId: required('duplicateOfId', 'Chọn báo cáo gốc') }
              : {}),
            ...(work?.assetId ? outcome : {}),
          };
      }
      for (const [index, photo] of photos.entries()) {
        progress(`Đang tải ảnh ${index + 1}/${photos.length}…`);
        const result = await client.upload(
          sourceReport?.id ?? null,
          work?.id ?? null,
          kind,
          photo,
          key(`upload:${report.id}:${work?.id ?? ''}:${kind}:${photo.id}`),
          signal,
        );
        if (!result.resourceId)
          throw new UserFeedbackError('Máy chủ chưa trả mã ảnh. Tải lại để kiểm tra.');
        evidenceIds.push(result.resourceId);
      }
      if (action === 'report-photo')
        return { incidentId: report.id, workOrderId: null, resourceId: evidenceIds[0] };
      if (!work && photos.length) {
        if (!versions.current.has(signature))
          versions.current.set(signature, (await client.get(report.id, signal)).version);
        input.version = versions.current.get(signature)!;
      }
      progress('Đang gửi thao tác…');
      if (action === 'cost-decision')
        return client.costDecision(
          report.id,
          values.entryId,
          input as { version: number; approve: boolean; reason: string },
          key('command'),
          signal,
        );
      if (work)
        return client.workCommand(
          work.id,
          action as keyof WorkCommands,
          input as WorkCommands[keyof WorkCommands],
          key('command'),
          signal,
        );
      return client.command(
        report.id,
        action as keyof IncidentCommands,
        input as IncidentCommands[keyof IncidentCommands],
        key('command'),
        signal,
      );
    });
  }
  const originals = useIncidentQuery<import('../../services/incidents').IncidentPage<Incident>>(
    action === 'duplicate'
      ? `${incidentRoot}?locationId=${report.locationId}${report.roomId ? '&roomId=' + report.roomId : ''}${report.assetId ? '&assetId=' + report.assetId : ''}&page=${originalPage}&pageSize=20`
      : null,
  );
  if (role === 'Owner' && !work)
    return <OwnerWebNotice task="Giao việc và quản lý chi phí khẩn cấp" />;
  if (!actions.length) return null;
  const primaryAction =
    role === 'Owner'
      ? actions.includes('asset-decision')
        ? 'asset-decision'
        : actions.includes('plan-decision')
          ? 'plan-decision'
          : actions.includes('verify')
            ? 'verify'
            : actions.includes('reassign')
              ? 'reassign'
              : actions[0]
      : work
        ? actions.includes('start')
          ? 'start'
          : work.status === 'Assigned' && actions.includes('fast-repair-start')
            ? 'fast-repair-start'
            : work.status === 'InProgress' && actions.includes('submit')
              ? 'submit'
              : actions.includes('proposal')
                ? 'proposal'
                : actions[0]
        : role === 'Tenant' && actions.includes('report-photo')
          ? 'report-photo'
          : actions[0];
  const selectAction = (id: string) => {
    setAction(id);
    setOriginalPage(1);
    setValues(
      id === 'rework' && work
        ? {
            description: work.description ?? '',
            expectedOutcome: work.expectedOutcome,
            cost: String(
              work.assignmentMode === 'DirectExecution'
                ? (work.directCostLimit ?? 0)
                : (work.estimatedCost ?? 0),
            ),
          }
        : {},
    );
    setPhotos([]);
    setConfirmed(false);
    setShowMore(false);
    setAssetPicker(false);
    setAssetLabel('');
  };
  return (
    <Box>
      <Heading title={role === 'Owner' ? 'Xem xét kết quả' : 'Cập nhật xử lý'} />
      {allowed.includes('fast-repair-start') && policy.loading && (
        <Text>Đang kiểm tra nhóm sửa chữa nhanh được Owner kích hoạt…</Text>
      )}
      {allowed.includes('fast-repair-start') && policy.error && (
        <Text style={ui.red}>
          Không tải được chính sách sửa nhanh. Bạn vẫn có thể gửi phương án sửa chữa thông thường.
        </Text>
      )}
      {!action ? (
        <>
          <Action disabled={mutation.busy} onPress={() => selectAction(primaryAction)}>
            {names[primaryAction]}
          </Action>
          {actions.length > 1 &&
            actionGroup === 'execution' &&
            actions
              .filter((id) => id !== primaryAction)
              .map((id) => (
                <Action
                  key={id}
                  secondary
                  disabled={mutation.busy}
                  onPress={() => selectAction(id)}
                >
                  {names[id]}
                </Action>
              ))}
          {actions.length > 1 && actionGroup !== 'execution' && (
            <>
              <Button compact mode="text" onPress={() => setShowMore((value) => !value)}>
                {showMore ? 'Ẩn thao tác khác' : 'Thao tác khác'}
              </Button>
              {showMore &&
                actions
                  .filter((id) => id !== primaryAction)
                  .map((id) => (
                    <Action
                      key={id}
                      secondary
                      disabled={mutation.busy}
                      onPress={() => selectAction(id)}
                    >
                      {names[id]}
                    </Action>
                  ))}
            </>
          )}
        </>
      ) : (
        <>
          <Text>{names[action]}</Text>
          <Button compact mode="text" disabled={mutation.busy} onPress={() => selectAction('')}>
            Quay lại chọn thao tác
          </Button>
        </>
      )}
      {assignment && (
        <>
          {(assignments.loading || staff.loading) && (
            <Text>Đang tải nhân viên được phân công…</Text>
          )}
          {(assignments.error || staff.error) && (
            <>
              <Text style={ui.red}>{assignments.error || staff.error}</Text>
              <Action
                secondary
                onPress={() => {
                  assignments.reload();
                  staff.reload();
                }}
              >
                Tải lại nhân viên
              </Action>
            </>
          )}
          <ChoiceField
            label="Nhân viên tại cơ sở"
            value={values.staffId ?? ''}
            disabled={mutation.busy}
            options={staffChoices.map((s) => ({ id: s.id, label: s.label }))}
            onChange={(id) => set('staffId', id)}
          />
        </>
      )}
      {action === 'work-orders' && (
        <>
          <Text>Tự động giao cho nhân viên đang phụ trách cơ sở.</Text>
          {field('description', 'Nội dung công việc', false, true)}
          {field('expectedOutcome', 'Kết quả yêu cầu', false, true)}
          {field('target', 'Hạn hoàn thành (dd/MM/yyyy HH:mm)')}
        </>
      )}
      {[
        'reject',
        'duplicate',
        'cancel',
        'revoke',
        'resolve',
        'reassign',
        'plan-decision',
        'cost-decision',
      ].includes(action) && field('reason', 'Lý do quyết định', false, true)}
      {action === 'duplicate' && (
        <>
          <Text style={ui.red}>{originals.error}</Text>
          <ChoiceField
            label="Báo cáo gốc cùng vị trí/tài sản"
            value={values.duplicateOfId ?? ''}
            disabled={mutation.busy}
            options={(originals.data?.items ?? [])
              .filter(
                (i) =>
                  i.id !== report.id &&
                  i.roomId === report.roomId &&
                  i.assetId === report.assetId &&
                  i.commonArea === report.commonArea &&
                  !['Duplicate', 'Rejected', 'Cancelled'].includes(i.status),
              )
              .map((i) => ({ id: i.id, label: i.code }))}
            onChange={(id) => set('duplicateOfId', id)}
          />
          <QueryState {...originals} />
          {originals.data && (
            <Pagination
              page={originalPage}
              total={originals.data.totalCount}
              loading={originals.loading || mutation.busy}
              onChange={(page) => {
                setOriginalPage(page);
                set('duplicateOfId', '');
              }}
            />
          )}
        </>
      )}
      {action === 'proposal' && (
        <>
          {field('inspection', 'Kết quả kiểm tra', false, true)}
          {field('solution', 'Phương án sửa chữa', false, true)}
          {field('minutes', 'Thời gian dự kiến (phút)', true)}
          {field('cost', 'Chi phí dự kiến (VND, tùy chọn)', true)}
          <ChoiceField
            label="Sử dụng vật tư"
            value={values.materials ?? 'false'}
            onChange={(value) => set('materials', value)}
            options={[
              { id: 'false', label: 'Không' },
              { id: 'true', label: 'Có, kể cả vật tư tồn kho' },
            ]}
          />
        </>
      )}
      {action === 'fast-repair-start' && (
        <>
          <Text>Chi phí 0 VND, không sử dụng vật tư. Owner sẽ nghiệm thu kết quả.</Text>
          <QueryState {...policy} />
          <ChoiceField
            label="Nhóm sửa nhanh đã kích hoạt"
            value={values.fastCategory ?? ''}
            onChange={(value) => set('fastCategory', value)}
            options={(policy.data?.activeCategories ?? []).map((id) => ({ id, label: id }))}
          />
          {policy.data?.activeCategories.length === 0 && (
            <Text>Owner chưa kích hoạt nhóm sửa nhanh. Gửi phương án sửa chữa để được duyệt.</Text>
          )}
          {field('inspection', 'Kết quả kiểm tra', false, true)}
          {field('solution', 'Cách xử lý không dùng vật tư', false, true)}
          {field('minutes', 'Thời gian dự kiến (phút)', true)}
        </>
      )}
      {action === 'fast-repair-fallback' &&
        field('note', 'Lý do cần chi phí hoặc vật tư', false, true)}
      {action === 'asset-proposal' && (
        <>
          <Text>{assetLabel || 'Đề xuất tạo tài sản mới hoặc chọn tài sản đã quản lý.'}</Text>
          <Button disabled={mutation.busy} onPress={() => setAssetPicker(true)}>
            Chọn tài sản đã quản lý
          </Button>
          {values.assetId && (
            <Button
              disabled={mutation.busy}
              onPress={() => {
                set('assetId', '');
                setAssetLabel('');
              }}
            >
              Đề xuất tài sản mới
            </Button>
          )}
          {assetPicker && (
            <IncidentLookupDialog<ReportingAsset>
              title="Chọn tài sản đúng phòng hoặc khu vực"
              prefix={`/api/v1/incidents/reporting-assets?locationId=${report.locationId}${report.roomId ? '&roomId=' + report.roomId : ''}`}
              load={(client, path, signal) => client.request(path, { signal })}
              identity={(asset) => asset.assetId}
              label={(asset) => asset.name}
              matches={(asset) =>
                asset.roomId === report.roomId &&
                (report.roomId !== null || asset.commonArea === report.commonArea) &&
                asset.status !== 'Retired'
              }
              selected={(asset) => asset.assetId === values.assetId}
              choose={(asset) => {
                set('assetId', asset.assetId);
                setAssetLabel(asset.name);
                setAssetPicker(false);
              }}
              close={() => setAssetPicker(false)}
            />
          )}
          {!values.assetId?.trim() && (
            <>
              {field('assetName', 'Tên tài sản mới')}
              {field('assetCategory', 'Loại tài sản')}
              {field('assetCondition', 'Hiện trạng tài sản', false, true)}
            </>
          )}
          {field('reason', 'Lý do đề xuất', false, true)}
        </>
      )}
      {action === 'asset-decision' && (
        <>
          <Text>
            {work?.proposedAssetName || 'Tài sản mới được đề xuất'} · {work?.proposedAssetCategory}{' '}
            · {work?.proposedAssetCondition}
          </Text>
          <ChoiceField
            label="Quyết định tài sản"
            value={values.approve ?? ''}
            onChange={(value) => set('approve', value)}
            options={[
              { id: 'true', label: 'Xác nhận' },
              { id: 'false', label: 'Từ chối' },
            ]}
          />
          {field('reason', 'Lý do quyết định', false, true)}
        </>
      )}
      {['plan-decision', 'cost-decision'].includes(action) && (
        <ChoiceField
          label="Quyết định phê duyệt"
          value={values.approve ?? ''}
          disabled={mutation.busy}
          options={[
            { id: 'true', label: 'Phê duyệt' },
            { id: 'false', label: 'Từ chối' },
          ]}
          onChange={(value) => set('approve', value)}
        />
      )}
      {action === 'plan-decision' && field('vendor', 'Đơn vị sửa chữa (tùy chọn)')}
      {action === 'cost-decision' && (
        <ChoiceField
          label="Khoản chi phí chờ duyệt"
          value={values.entryId ?? ''}
          disabled={mutation.busy}
          options={emergencyActions
            .filter((e) => e.requestedCost !== null && e.costApproved === null)
            .map((e) => ({
              id: e.id,
              label: `${e.requestedCost?.toLocaleString('vi-VN')} đ · Chờ quyết định`,
            }))}
          onChange={(id) => set('entryId', id)}
        />
      )}
      {['progress', 'blocker', 'submit', 'emergency-actions'].includes(action) &&
        field(
          'note',
          action === 'emergency-actions'
            ? 'Biện pháp an toàn đã thực hiện và khó khăn còn gặp phải'
            : action === 'submit'
              ? 'Kết quả sửa chữa'
              : 'Nội dung cập nhật',
          false,
          true,
        )}
      {action === 'emergency-response/submit' && (
        <>
          {field('result', 'Kết quả ứng phó đã thực hiện', false, true)}
          <ChoiceField
            label="Tình trạng an toàn hiện tại"
            value={values.safetyStatus ?? ''}
            disabled={mutation.busy}
            options={[
              { id: 'Safe', label: 'Đã an toàn, không còn nguy cơ' },
              { id: 'TemporarilyContained', label: 'Đã cô lập tạm thời, còn việc cần khắc phục' },
              { id: 'Uncontrolled', label: 'Chưa kiểm soát được nguy cơ' },
            ]}
            onChange={(value) => set('safetyStatus', value)}
          />
          {values.safetyStatus &&
            values.safetyStatus !== 'Safe' &&
            field('remainingRisk', 'Nguy cơ còn tồn tại và biện pháp kiểm soát', false, true)}
          <ChoiceField
            label="Có cần sửa chữa sau ứng phó không?"
            value={values.repairRequired ?? ''}
            disabled={mutation.busy}
            options={[
              { id: 'false', label: 'Không cần sửa chữa' },
              { id: 'true', label: 'Cần tạo lệnh sửa chữa' },
            ]}
            onChange={(value) => set('repairRequired', value)}
          />
          <Text style={ui.muted}>
            Gửi kết quả sẽ chuyển hồ sơ sang Owner xác nhận. Bạn không thể tự đóng sự cố.
          </Text>
        </>
      )}
      {action === 'rework' && (
        <>
          {field('reason', 'Lý do yêu cầu làm lại', false, true)}
          {field('description', 'Nội dung công việc', false, true)}
          {field('expectedOutcome', 'Kết quả cần đạt', false, true)}
          {field('target', 'Hạn hoàn thành (dd/MM/yyyy HH:mm)')}
          {field('cost', 'Chi phí tối đa (VND)', true)}
        </>
      )}
      {['verify', 'direct-completion', 'emergency-actions'].includes(action) && (
        <>
          {field(
            'cost',
            action === 'emergency-actions'
              ? 'Chi phí đề nghị (VND, tùy chọn)'
              : 'Chi phí thực tế (VND, nhập 0 nếu không có)',
            true,
          )}
          {action !== 'emergency-actions' && field('result', 'Kết quả xác nhận', false, true)}
        </>
      )}
      {action === 'verify' &&
        work?.assignmentMode !== 'DirectExecution' &&
        field('variance', 'Lý do chênh lệch chi phí (nếu có)', false, true)}
      {assetOutcome && (
        <>
          {field('assetCondition', 'Hiện trạng tài sản sau xử lý', false, true)}
          <ChoiceField
            label="Trạng thái tài sản sau xử lý"
            value={values.assetStatus ?? ''}
            disabled={mutation.busy}
            options={[
              { id: '0', label: 'Hoạt động' },
              { id: '1', label: 'Cần sửa' },
              { id: '3', label: 'Ngừng sử dụng' },
            ]}
            onChange={(v) => set('assetStatus', v)}
          />
        </>
      )}
      {needsPhotos && (
        <IncidentEvidencePicker
          value={photos}
          onChange={(next) => {
            setPhotos(next);
            setConfirmed(false);
          }}
          disabled={mutation.busy}
        />
      )}
      {!!action && (
        <>
          <Checkbox.Item
            mode="android"
            label="Tôi đã kiểm tra thông tin và xác nhận gửi thao tác này"
            status={confirmed ? 'checked' : 'unchecked'}
            disabled={mutation.busy}
            onPress={() => setConfirmed(!confirmed)}
          />
          <Action
            minHeight={role === 'Owner' ? 48 : 44}
            loading={mutation.busy}
            disabled={!confirmed || mutation.busy}
            onPress={() => (role === 'Owner' ? setConfirmDecision(true) : void execute())}
          >
            {mutation.busy ? 'Đang gửi cập nhật…' : names[action]}
          </Action>
        </>
      )}
      <Portal>
        <Dialog
          visible={confirmDecision}
          onDismiss={() => !mutation.busy && setConfirmDecision(false)}
        >
          <Dialog.Title>{names[action] || 'Xác nhận quyết định'}</Dialog.Title>
          <Dialog.Content>
            <Text>Gửi quyết định sau khi đã kiểm tra phương án, kết quả và ảnh minh chứng?</Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button
              contentStyle={{ minHeight: 48 }}
              disabled={mutation.busy}
              onPress={() => setConfirmDecision(false)}
            >
              Quay lại
            </Button>
            <Button
              contentStyle={{ minHeight: 48 }}
              disabled={mutation.busy}
              loading={mutation.busy}
              onPress={() => {
                setConfirmDecision(false);
                void execute();
              }}
            >
              Xác nhận gửi
            </Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
      {!!mutation.progress && <Text accessibilityRole="status">{mutation.progress}</Text>}
      {!!mutation.error && (
        <Text accessibilityRole="alert" style={ui.red}>
          {mutation.error}
        </Text>
      )}
    </Box>
  );
}
