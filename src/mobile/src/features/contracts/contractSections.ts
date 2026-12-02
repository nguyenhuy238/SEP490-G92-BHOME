import {
  contractActions,
  type ContractAction,
  type ContractSummary,
} from '../../../../../packages/client-core/src/contracts';

export function ownerMoveOutAction(
  contract: Parameters<typeof contractActions>[0],
  moveOut: Parameters<typeof contractActions>[1],
  role: string,
): ContractAction | undefined {
  if (
    role !== 'Owner' ||
    contract.status !== 'Active' ||
    !['Main', 'Renewal'].includes(contract.kind) ||
    (moveOut && moveOut.status !== 'Rejected')
  )
    return undefined;
  return {
    operation: 'owner-move-out',
    label: 'Trả phòng',
    fields: [
      { name: 'proposedDate', label: 'Ngày bàn giao trả phòng', type: 'date' },
      { name: 'reason', label: 'Lý do', type: 'multiline', max: 2000 },
    ],
    warning:
      'Ngày bàn giao không được trước ngày hết hạn hợp đồng. Máy chủ kiểm tra điều kiện và tạo nhiệm vụ trả phòng; chưa kết thúc hợp đồng.',
  };
}

export function mobileContractActions(...args: Parameters<typeof contractActions>) {
  return contractActions(...args).filter(
    (action) =>
      action.operation !== 'move-out/settlement' &&
      action.operation !== 'move-out/complete' &&
      !(
        args[2] === 'Owner' &&
        ['renewals', 'holding-conversion', 'deposit-verifications'].includes(action.operation)
      ),
  );
}

export const contractSections = [
  { id: 'overview', label: 'Tổng quan' },
  { id: 'signing', label: 'Ký & kích hoạt' },
  { id: 'handover', label: 'Bàn giao' },
  { id: 'lifecycle', label: 'Gia hạn & trả phòng' },
  { id: 'history', label: 'Lịch sử' },
] as const;
export type ContractSection = (typeof contractSections)[number]['id'];

export function groupContracts(items: ContractSummary[]) {
  const groups = [
    { id: 'draft', title: '1. Hồ sơ nháp', items: [] as ContractSummary[] },
    { id: 'waiting', title: '2. Chờ ký / kích hoạt', items: [] as ContractSummary[] },
    { id: 'active', title: '3. Đang thuê', items: [] as ContractSummary[] },
    { id: 'renewal', title: '4. Bản gia hạn', items: [] as ContractSummary[] },
    { id: 'closed', title: '5. Đã kết thúc / hủy', items: [] as ContractSummary[] },
  ];
  for (const contract of items) {
    const index = ['Terminated', 'Superseded', 'Cancelled'].includes(contract.status)
      ? 4
      : contract.kind === 'Renewal'
        ? 3
        : contract.onboardingDraft || contract.status === 'Draft'
          ? 0
          : ['PendingSigning', 'PendingActivation'].includes(contract.status)
            ? 1
            : 2;
    groups[index]!.items.push(contract);
  }
  return groups.filter((group) => group.items.length > 0);
}

export function contractActionSection(operation: string): ContractSection {
  if (
    [
      'renewals',
      'renewal-cancellation',
      'termination-requests',
      'expiry-move-out',
      'owner-move-out',
      'forced-move-out',
    ].includes(operation) ||
    operation.startsWith('move-out/')
  )
    return 'lifecycle';
  if (
    operation.startsWith('signing') ||
    operation.startsWith('holding-') ||
    ['activate', 'deposit-verifications', 'cancel'].includes(operation)
  )
    return 'signing';
  return 'overview';
}
