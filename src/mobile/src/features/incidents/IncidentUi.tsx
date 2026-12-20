import React, { useState } from 'react';
import { Image, Modal, View } from 'react-native';
import { ActivityIndicator, Button, Icon, Text, TouchableRipple } from 'react-native-paper';
import { colors as c } from '../../theme/theme';
import { Box, Heading, ui } from '../../components/WorkspaceKit';
import { usePrivatePhoto } from '../../lib/usePrivatePhoto';
import { useSession } from '../../lib/SessionProvider';
import type { Incident } from '../../services/incidents';
import {
  incidentClient,
  incidentError,
  incidentText,
  type IncidentActivity,
  type IncidentEvidence,
} from '../../services/incidents';
import { formatInstant } from '../../../../../packages/client-core/src/localization';
import { formatContractMoney } from '../../../../../packages/client-core/src/contracts';

export function IncidentInfo({ label, value }: { label: string; value: unknown }) {
  if (value === null || value === undefined || value === '') return null;
  return (
    <Text selectable>
      {label}: {String(value)}
    </Text>
  );
}
export function Details({
  title = 'Thông tin tham chiếu',
  children,
}: {
  title?: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const { session } = useSession();
  if (session?.roles.includes('Owner')) return null;
  return (
    <View style={{ gap: 6 }}>
      <Button onPress={() => setOpen(!open)}>
        {open ? 'Ẩn ' : 'Xem '}
        {title.toLowerCase()}
      </Button>
      {open && children}
    </View>
  );
}
export function incidentDate(value: string | null) {
  return value ? formatInstant(value) : 'Chưa có thông tin';
}
export function incidentMoney(value: number | null) {
  if (value === null) return 'Chưa có thông tin';
  return Number.isSafeInteger(value)
    ? formatContractMoney(String(value))
    : 'Số tiền vượt giới hạn hiển thị chính xác; cần đối chiếu lại.';
}

export function IncidentPlace({ report }: { report: Incident }) {
  return (
    <Box>
      <Heading title="Vị trí và tài sản" />
      <IncidentInfo label="Cơ sở" value={report.locationName} />
      <IncidentInfo label="Phòng" value={report.roomNumber} />
      <IncidentInfo label="Khu vực chung" value={report.commonArea} />
      <IncidentInfo label="Tài sản" value={report.assetName} />
    </Box>
  );
}

export function EvidenceImage({
  incidentId,
  evidence,
  size = 104,
}: {
  incidentId: string | null;
  evidence: IncidentEvidence;
  size?: number;
}) {
  const { api } = useSession();
  const [attempt, setAttempt] = useState(1);
  const [displayError, setError] = useState('');
  const [open, setOpen] = useState(false);
  const key = 'incident:' + (evidence.workOrderId || incidentId) + ':' + evidence.id;
  const thumbnail = usePrivatePhoto(api, key + ':thumbnail:' + attempt, (signal) =>
    incidentClient(api!).evidence(
      incidentId,
      evidence.id,
      signal,
      evidence.workOrderId,
      'thumbnail',
    ),
  );
  const full = usePrivatePhoto(api, open ? key + ':preview' : null, (signal) =>
    incidentClient(api!).evidence(incidentId, evidence.id, signal, evidence.workOrderId, 'preview'),
  );
  const uri = thumbnail.uri;
  const loading = thumbnail.loading;
  const error = displayError || (thumbnail.error ? incidentError(thumbnail.error) : '');
  const retry = () => {
    setError('');
    setAttempt(attempt + 1);
  };
  // Ô ảnh thu nhỏ: bấm ảnh để xem toàn màn hình; nút tải lại là biểu tượng nhỏ cạnh tên ảnh.
  return (
    <View style={{ width: size, gap: 4 }}>
      <TouchableRipple
        accessibilityRole="button"
        accessibilityLabel="Xem ảnh toàn màn hình"
        disabled={!uri}
        onPress={() => setOpen(true)}
        style={{
          width: size,
          height: size,
          borderRadius: 10,
          overflow: 'hidden',
          backgroundColor: c.tint,
          borderWidth: 1,
          borderColor: c.border,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {uri ? (
          <Image
            source={{ uri }}
            accessibilityLabel="Ảnh minh chứng đã tải từ máy chủ"
            style={{ width: size, height: size }}
            resizeMode="cover"
            onError={() => setError('Không hiển thị được ảnh. Hãy tải lại.')}
          />
        ) : loading ? (
          <ActivityIndicator />
        ) : (
          <Text style={[ui.muted, { fontSize: 11 }]}>Chưa tải</Text>
        )}
      </TouchableRipple>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
        <Text numberOfLines={1} style={[ui.muted, { fontSize: 11, flex: 1 }]}>
          {incidentText(evidence.kind)}
        </Text>
        <TouchableRipple
          accessibilityRole="button"
          accessibilityLabel={uri ? 'Tải lại ảnh' : 'Tải ảnh minh chứng'}
          disabled={loading}
          onPress={retry}
          borderless
          style={{ padding: 4, borderRadius: 12 }}
        >
          <Icon source="refresh" size={16} color={loading ? c.border : c.muted} />
        </TouchableRipple>
      </View>
      {!!error && (
        <Text accessibilityRole="alert" style={[ui.red, { fontSize: 11 }]}>
          {error}
        </Text>
      )}
      <Modal visible={open && !!uri} onRequestClose={() => setOpen(false)} animationType="fade">
        <View style={{ flex: 1, padding: 24 }}>
          <Button onPress={() => setOpen(false)}>Đóng ảnh</Button>
          {!!uri && (
            <Image
              source={{ uri: full.uri || uri }}
              accessibilityLabel="Ảnh minh chứng toàn màn hình"
              style={{ flex: 1 }}
              resizeMode="contain"
            />
          )}
        </View>
      </Modal>
    </View>
  );
}

// Ô ảnh xếp thành lưới nhiều cột.
export function EvidenceGrid({ children }: { children: React.ReactNode }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>{children}</View>;
}

// Owner-only event snapshots: known fields are rendered as labeled facts, never raw JSON.
const eventFields: Record<string, string> = {
  Severity: 'Mức độ',
  Description: 'Nội dung công việc',
  DirectCostLimit: 'Hạn mức chi phí',
  MaxCost: 'Chi phí tối đa',
  ExpectedOutcome: 'Kết quả yêu cầu',
  TargetCompletionAt: 'Hạn hoàn thành',
  InspectionResult: 'Kết quả kiểm tra',
  Solution: 'Phương án',
  EstimatedMinutes: 'Thời gian dự kiến (phút)',
  EstimatedCompletionAt: 'Dự kiến hoàn thành',
  PreviousCost: 'Chi phí được duyệt trước đó',
  DecisionReason: 'Lý do quyết định',
  EstimatedCost: 'Chi phí dự kiến',
  ProposalVersion: 'Phiên bản phương án',
  Approve: 'Phê duyệt',
  Vendor: 'Đơn vị sửa chữa',
  ActualCost: 'Chi phí thực tế',
  CostVarianceReason: 'Lý do chênh lệch',
  AssetStatus: 'Trạng thái tài sản',
  AssetCondition: 'Hiện trạng tài sản',
  RequestedCost: 'Chi phí đề nghị',
  Result: 'Kết quả',
  Note: 'Ghi chú',
  Status: 'Trạng thái',
  Version: 'Phiên bản',
};
export function eventFacts(value: string | null): { label: string; value: string }[] {
  if (!value) return [];
  try {
    const facts: { label: string; value: string }[] = [];
    const visit = (object: unknown, depth: number) => {
      if (!object || typeof object !== 'object' || depth > 2 || Array.isArray(object)) return;
      Object.entries(object).forEach(([key, entry]) => {
        if (key.toLowerCase() === 'input') {
          visit(entry, depth + 1);
          return;
        }
        const label = eventFields[key];
        if (!label || entry === null || entry === undefined) return;
        if (Array.isArray(entry))
          facts.push({ label, value: entry.filter((v) => typeof v === 'string').join(', ') });
        else if (typeof entry !== 'object')
          facts.push({
            label,
            value:
              typeof entry === 'boolean'
                ? entry
                  ? 'Có'
                  : 'Không'
                : [
                      'EstimatedCost',
                      'ActualCost',
                      'RequestedCost',
                      'PreviousCost',
                      'DirectCostLimit',
                      'MaxCost',
                    ].includes(key) && typeof entry === 'number'
                  ? incidentMoney(entry)
                  : ['TargetCompletionAt', 'EstimatedCompletionAt'].includes(key) &&
                      typeof entry === 'string'
                    ? incidentDate(entry)
                    : key === 'AssetStatus' && typeof entry === 'number'
                      ? (['Hoạt động', 'Cần sửa', 'Đang sửa', 'Ngừng sử dụng'][entry] ??
                        String(entry))
                      : key === 'Severity' && typeof entry === 'number'
                        ? (['Thông thường', 'Khẩn cấp'][entry] ?? String(entry))
                        : key === 'Status' && typeof entry === 'number'
                          ? ([
                              'Đã phân công',
                              'Chờ duyệt phương án',
                              'Đang sửa',
                              'Chờ nghiệm thu',
                              'Đã nghiệm thu',
                              'Đã hủy',
                            ][entry] ?? String(entry))
                          : incidentText(String(entry)),
          });
      });
    };
    visit(JSON.parse(value), 0);
    return facts;
  } catch {
    return [];
  }
}
// These work-order activities are restricted to Owner permissions by the API.
// Classify them by action, not the current assignee (which may change over time).
const ownerWorkActions = new Set([
  'assigned',
  'reassigned',
  'plan_approved',
  'plan_rejected',
  'cost_adjustment_approved',
  'cost_adjustment_rejected',
  'verified',
  'rework',
  'work_order_cancelled',
  'work_order_revoked',
  'asset_confirmed',
  'asset_rejected',
]);

export function IncidentTimeline({
  items,
  owner,
  evidence = [],
  incidentId = null,
  actorId,
  assignedStaffId,
  assignedStaffName,
}: {
  items: IncidentActivity[];
  owner: boolean;
  evidence?: IncidentEvidence[];
  incidentId?: string | null;
  actorId?: string;
  assignedStaffId?: string;
  assignedStaffName?: string | null;
}) {
  return (
    <>
      {items.map((item, index) => {
        const ownerStep = ownerWorkActions.has(item.action);
        const actor = !item.actorId
          ? ''
          : ownerStep
            ? 'Owner'
            : item.actorId === actorId
              ? 'Bạn'
              : item.actorId === assignedStaffId
                ? assignedStaffName || 'Nhân viên phụ trách'
                : 'Người thực hiện';
        // Màu theo người thực hiện: Owner = cam, Staff = xanh; mốc mới nhất có chấm to hơn.
        const tone = ownerStep ? c.amber : c.blue;
        const photos = evidence.filter((image) => image.activityId === item.id);
        return (
          <View key={item.id} style={{ flexDirection: 'row', gap: 12 }}>
            <View style={{ alignItems: 'center', width: 14 }}>
              <View
                style={{
                  width: index === 0 ? 14 : 10,
                  height: index === 0 ? 14 : 10,
                  borderRadius: 7,
                  marginTop: index === 0 ? 4 : 6,
                  backgroundColor: index === 0 ? tone : c.white,
                  borderWidth: 2,
                  borderColor: tone,
                }}
              />
              {index < items.length - 1 && (
                <View style={{ flex: 1, width: 2, backgroundColor: c.border, marginTop: 4 }} />
              )}
            </View>
            <View style={{ flex: 1, gap: 6, paddingBottom: 18 }}>
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
                <Text
                  style={{ flex: 1, fontSize: 15, lineHeight: 21, fontWeight: '700', color: c.ink }}
                >
                  {incidentText(item.action)}
                </Text>
                <Text style={[ui.muted, { fontSize: 12, lineHeight: 21 }]}>
                  {incidentDate(item.occurredAt)}
                </Text>
              </View>
              {!!actor && (
                <View
                  style={{
                    alignSelf: 'flex-start',
                    paddingHorizontal: 8,
                    paddingVertical: 2,
                    borderRadius: 10,
                    backgroundColor: ownerStep ? c.amberSoft : c.tint,
                  }}
                >
                  <Text
                    style={{ fontSize: 12, fontWeight: '600', color: ownerStep ? c.amber : c.blue }}
                  >
                    {actor}
                  </Text>
                </View>
              )}
              {!!item.note && (
                <Text
                  style={{
                    backgroundColor: c.soft,
                    borderRadius: 10,
                    paddingHorizontal: 10,
                    paddingVertical: 8,
                    fontSize: 14,
                    lineHeight: 20,
                  }}
                >
                  {item.note}
                </Text>
              )}
              {owner &&
                eventFacts(item.dataJson).map((fact, i) => (
                  <IncidentInfo key={i} label={fact.label} value={fact.value} />
                ))}
              {photos.length > 0 && (
                <EvidenceGrid>
                  {photos.map((image) => (
                    <EvidenceImage
                      key={image.id}
                      incidentId={incidentId}
                      evidence={image}
                      size={76}
                    />
                  ))}
                </EvidenceGrid>
              )}
            </View>
          </View>
        );
      })}
      {evidence.some((image) => !image.activityId) && (
        <Box>
          <Heading title="Ảnh chưa gắn với mốc tiến độ" />
          <EvidenceGrid>
            {evidence
              .filter((image) => !image.activityId)
              .map((image) => (
                <EvidenceImage key={image.id} incidentId={incidentId} evidence={image} />
              ))}
          </EvidenceGrid>
        </Box>
      )}
    </>
  );
}
