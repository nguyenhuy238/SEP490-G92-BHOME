import React from 'react';
import { View } from 'react-native';
import { Text } from 'react-native-paper';
import type { Incident, WorkOrder } from '../../services/incidents';
import { colors as c } from '../../theme/theme';

// Thanh tiến trình chỉ để hiển thị; không ảnh hưởng luật thao tác.
const doneStatuses = ['Resolved', 'Rejected', 'Duplicate', 'Cancelled'];
export function incidentSteps(report: Incident): { steps: string[]; current: number } | null {
  if (
    report.status === 'Rejected' ||
    report.status === 'Duplicate' ||
    report.status === 'Cancelled'
  )
    return null;
  if (report.severity === 'Emergency') {
    // Bước Sửa chữa chỉ hiện khi Staff báo cần sửa hoặc Owner chuyển sửa chữa.
    const repair =
      report.emergencyRepairRequired === true ||
      report.emergencyResponseDecision === 'ConfirmAndRepair' ||
      report.emergencyResponseStatus === 'Contained';
    const steps = repair
      ? ['Báo cáo', 'Tiếp nhận', 'Ứng phó', 'Xác nhận', 'Sửa chữa', 'Hoàn tất']
      : ['Báo cáo', 'Tiếp nhận', 'Ứng phó', 'Xác nhận', 'Hoàn tất'];
    if (report.status === 'Resolved') return { steps, current: steps.length };
    const map: Record<string, number> = {
      AwaitingAcknowledgement: 1,
      Responding: 2,
      ReworkRequired: 2,
      PendingOwnerConfirmation: 3,
      Contained: 4,
    };
    const st = report.emergencyResponseStatus;
    return { steps, current: st ? (map[st] ?? 1) : report.acknowledgedAt ? 2 : 1 };
  }
  const steps = ['Đã gửi', 'Phân công', 'Đang sửa', 'Nghiệm thu', 'Hoàn tất'];
  if (doneStatuses.includes(report.status)) return { steps, current: steps.length };
  if (report.status === 'Submitted') return { steps, current: 1 };
  const work = report.openWorkOrderStatus;
  const current = work === 'InProgress' ? 2 : work === 'PendingVerification' ? 3 : work ? 1 : 1;
  return { steps, current };
}
export function workSteps(work: WorkOrder): { steps: string[]; current: number } | null {
  if (work.status === 'Cancelled' || work.closureKind === 'Revoked') return null;
  const direct = work.assignmentMode === 'DirectExecution';
  const steps = direct
    ? ['Giao việc', 'Đang sửa', 'Nghiệm thu', 'Hoàn tất']
    : ['Giao việc', 'Phương án', 'Đang sửa', 'Nghiệm thu', 'Hoàn tất'];
  const off = direct ? 1 : 0;
  const map: Record<string, number> = {
    Assigned: work.canStart ? 2 - off : 1,
    PendingApproval: work.canStart ? 2 : 1,
    InProgress: 2 - off,
    PendingVerification: 3 - off,
    Verified: steps.length,
  };
  return { steps, current: map[work.status] ?? 1 };
}
// Kiểu gọn hiện đại: "Bước 3/5 · Đang sửa" + thanh tiến độ chia đoạn, bước kế tiếp chữ mờ.
export function IncidentStepper({ model }: { model: { steps: string[]; current: number } | null }) {
  if (!model) return null;
  const total = model.steps.length;
  const finished = model.current >= total;
  const index = Math.min(model.current, total - 1);
  const label = finished ? 'Hoàn tất' : model.steps[index];
  const next = !finished && index + 1 < total ? model.steps[index + 1] : '';
  return (
    <View
      accessibilityLabel={`Tiến trình: bước ${index + 1} trên ${total}, ${label}`}
      style={{ gap: 8, marginTop: 2 }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View
          style={{
            paddingHorizontal: 8,
            paddingVertical: 2,
            borderRadius: 10,
            backgroundColor: finished ? c.greenSoft : c.tint,
          }}
        >
          <Text style={{ fontSize: 12, fontWeight: '700', color: finished ? c.green : c.primary }}>
            {finished ? '✓' : `${index + 1}/${total}`}
          </Text>
        </View>
        <Text style={{ flex: 1, fontSize: 14, fontWeight: '700', color: c.ink }}>{label}</Text>
        {!!next && <Text style={{ fontSize: 12, color: c.muted }}>Tiếp: {next}</Text>}
      </View>
      <View style={{ flexDirection: 'row', gap: 4 }}>
        {model.steps.map((step, i) => (
          <View
            key={step}
            style={{
              flex: 1,
              height: 6,
              borderRadius: 3,
              backgroundColor:
                i < model.current ? c.green : i === model.current ? c.primary : '#e3e7f0',
            }}
          />
        ))}
      </View>
    </View>
  );
}
