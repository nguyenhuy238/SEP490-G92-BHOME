import { describe, expect, it } from 'vitest';
import { incidentNextStep, workNextStep } from '../features/incidents/incidentNextStep';
import type { Incident, WorkOrder } from '../services/incidents';

const report = {
  status: 'Submitted',
  severity: 'Normal',
  acknowledgedAt: null,
} as Incident;
const work = {
  status: 'Assigned',
  assignmentMode: 'ProposalRequired',
  canStart: false,
} as WorkOrder;

describe('Staff incident next step', () => {
  it('keeps reports with no assigned work waiting for Owner review', () => {
    expect(incidentNextStep(report)).toMatch(/Chờ Owner xem xét/);
    expect(
      incidentNextStep({ ...report, status: 'InProgress', openWorkOrderStatus: 'Assigned' }),
    ).toMatch(/công việc sửa chữa liên quan/);
  });

  it('distinguishes emergency response from Owner confirmation and rework', () => {
    const emergency = { ...report, severity: 'Emergency' as const };
    expect(incidentNextStep(emergency)).toMatch(/Tiếp nhận/);
    expect(incidentNextStep({ ...emergency, emergencyResponseStatus: 'Responding' })).toMatch(
      /Cập nhật ứng phó/,
    );
    expect(
      incidentNextStep({ ...emergency, emergencyResponseStatus: 'PendingOwnerConfirmation' }),
    ).toMatch(/Chờ Owner xác nhận/);
    expect(incidentNextStep({ ...emergency, emergencyResponseStatus: 'ReworkRequired' })).toMatch(
      /ứng phó lại/,
    );
    expect(incidentNextStep({ ...emergency, status: 'Resolved' })).toMatch(/đã đóng/);
  });
});

describe('Staff repair next step', () => {
  it('shows the actual next step for proposal, approval, start, execution and verification', () => {
    expect(workNextStep(work, true)).toMatch(/gửi phương án/);
    expect(workNextStep({ ...work, status: 'PendingApproval' }, true)).toMatch(/Chờ Owner duyệt/);
    expect(workNextStep({ ...work, status: 'PendingApproval', canStart: true }, true)).toMatch(
      /Bắt đầu sửa chữa/,
    );
    expect(workNextStep({ ...work, status: 'InProgress' }, true)).toMatch(/gửi kết quả/);
    expect(workNextStep({ ...work, status: 'PendingVerification' }, true)).toMatch(
      /Chờ Owner nghiệm thu/,
    );
    expect(workNextStep({ ...work, status: 'Verified' }, true)).toMatch(/đã nghiệm thu/);
  });

  it('preserves direct execution and read-only cases without proposing unavailable actions', () => {
    expect(
      workNextStep({ ...work, assignmentMode: 'DirectExecution', canStart: true }, true),
    ).toMatch(/Bắt đầu/);
    expect(workNextStep({ ...work, status: 'InProgress' }, false)).toMatch(/Theo dõi hồ sơ/);
    expect(workNextStep({ ...work, status: 'Cancelled', closureKind: 'Revoked' }, true)).toMatch(
      /Chỉ xem lại/,
    );
  });
});
