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
    const steps = ['Báo cáo', 'Tiếp nhận', 'Ứng phó', 'Xác nhận', 'Hoàn tất'];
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
export function IncidentStepper({ model }: { model: { steps: string[]; current: number } | null }) {
  if (!model) return null;
  return (
    <View
      accessibilityLabel={`Tiến trình: bước ${Math.min(model.current + 1, model.steps.length)} trên ${model.steps.length}, ${model.steps[Math.min(model.current, model.steps.length - 1)]}`}
      style={{ flexDirection: 'row', marginTop: 4 }}
    >
      {model.steps.map((label, i) => {
        const done = i < model.current;
        const cur = i === model.current;
        return (
          <View key={label} style={{ flex: 1, alignItems: 'center', gap: 4 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', width: '100%' }}>
              <View
                style={{
                  flex: 1,
                  height: 2,
                  backgroundColor: i === 0 ? 'transparent' : done || cur ? c.green : c.border,
                }}
              />
              <View
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: 11,
                  borderWidth: 2,
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderColor: done ? c.green : cur ? c.primary : c.border,
                  backgroundColor: done ? c.green : c.white,
                }}
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: '700',
                    color: done ? c.white : cur ? c.primary : c.muted,
                  }}
                >
                  {done ? '✓' : i + 1}
                </Text>
              </View>
              <View
                style={{
                  flex: 1,
                  height: 2,
                  backgroundColor:
                    i === model.steps.length - 1 ? 'transparent' : done ? c.green : c.border,
                }}
              />
            </View>
            <Text
              numberOfLines={2}
              style={{
                fontSize: 11,
                lineHeight: 14,
                textAlign: 'center',
                color: cur ? c.primary : c.muted,
                fontWeight: cur ? '700' : '400',
              }}
            >
              {label}
            </Text>
          </View>
        );
      })}
    </View>
  );
}
