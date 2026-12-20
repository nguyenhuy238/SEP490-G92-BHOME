import type { Incident, WorkOrder } from '../../services/incidents';

export function incidentNextStep(report: Incident, hasActiveWork = false): string {
  if (['Resolved', 'Rejected', 'Duplicate', 'Cancelled'].includes(report.status))
    return 'Hồ sơ đã đóng. Xem kết quả tại công việc sửa chữa liên quan nếu có.';
  if (report.severity === 'Emergency') {
    switch (report.emergencyResponseStatus) {
      case 'PendingOwnerConfirmation':
        return 'Chờ Owner xác nhận kết quả ứng phó.';
      case 'ReworkRequired':
        return 'Cần ứng phó lại theo yêu cầu của Owner.';
      case 'Contained':
        return 'Đã kiểm soát nguy cơ. Theo dõi công việc sửa chữa liên quan.';
      case 'Responding':
        return 'Cập nhật ứng phó và gửi kết quả để Owner xác nhận.';
      case 'AwaitingAcknowledgement':
        return 'Tiếp nhận sự cố và thực hiện ứng phó an toàn.';
      default:
        return report.acknowledgedAt
          ? 'Cập nhật các hành động ứng phó khẩn cấp.'
          : 'Tiếp nhận sự cố và thực hiện ứng phó an toàn.';
    }
  }
  if (report.openWorkOrderStatus || hasActiveWork)
    return 'Theo dõi hoặc xử lý công việc sửa chữa liên quan.';
  return report.status === 'Submitted'
    ? 'Chờ Owner xem xét và phân công xử lý.'
    : 'Theo dõi quyết định và công việc liên quan của Owner.';
}

export function workNextStep(work: WorkOrder, assignedToMe: boolean): string {
  if (work.status === 'Verified') return 'Owner đã nghiệm thu. Xem lại kết quả và lịch sử.';
  if (work.status === 'Cancelled' || work.closureKind === 'Revoked')
    return 'Công việc đã đóng. Chỉ xem lại hồ sơ.';
  if (!assignedToMe) return 'Theo dõi hồ sơ. Nhân viên được phân công sẽ thực hiện.';
  if (work.status === 'PendingVerification') return 'Chờ Owner nghiệm thu kết quả đã gửi.';
  if (work.status === 'InProgress') return 'Cập nhật tiến độ hoặc gửi kết quả để Owner nghiệm thu.';
  if (work.canStart) return 'Bắt đầu sửa chữa theo phương án hoặc hạn mức được phép.';
  if (work.planApproved) return 'Phương án đã được duyệt. Theo dõi điều kiện bắt đầu sửa chữa.';
  if (work.status === 'PendingApproval')
    return 'Chờ Owner duyệt phương án sửa chữa hoặc cập nhật phương án khi cần.';
  if (work.assignmentMode === 'DirectExecution') return 'Theo dõi điều kiện bắt đầu sửa chữa.';
  return 'Kiểm tra hiện trạng và gửi phương án sửa chữa.';
}
