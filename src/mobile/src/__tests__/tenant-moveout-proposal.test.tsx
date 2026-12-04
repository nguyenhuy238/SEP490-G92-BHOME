// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  contractClient,
  type ContractRequest,
  type MoveOutProposalSettlement,
} from '../../../../packages/client-core/src/contracts';

const navigation = vi.hoisted(() => ({ go: vi.fn() }));
vi.mock('../features/workspace/WorkspaceProvider', () => ({
  useWorkspace: () => navigation,
}));

vi.mock('../lib/randomUUID', () => ({
  randomUUID: () => 'c353627c-64f3-4961-b606-c16455c85369',
}));
vi.mock('../theme/theme', () => ({
  colors: {
    navy: '#001637',
    blue: '#1052cf',
    white: '#ffffff',
    border: '#e2e8f0',
    muted: '#64748b',
    green: '#168565',
    red: '#ba1a1a',
  },
}));
vi.mock('react-native', () => ({
  View: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  ScrollView: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Modal: ({ children, visible }: { children: React.ReactNode; visible: boolean }) =>
    visible ? <div role="dialog">{children}</div> : null,
  StyleSheet: { create: <T,>(value: T) => value, hairlineWidth: 1 },
  useWindowDimensions: () => ({ width: 320, height: 741, scale: 1, fontScale: 1 }),
}));
vi.mock('react-native-paper', () => ({
  Text: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Icon: () => <span />,
  Button: ({
    children,
    onPress,
    disabled,
  }: {
    children: React.ReactNode;
    onPress: () => void;
    disabled?: boolean;
  }) => (
    <button disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
  TouchableRipple: ({
    children,
    onPress,
    accessibilityLabel,
  }: {
    children: React.ReactNode;
    onPress: () => void;
    accessibilityLabel: string;
  }) => (
    <button aria-label={accessibilityLabel} onClick={onPress}>
      {children}
    </button>
  ),
  Checkbox: {
    Item: ({
      label,
      status,
      onPress,
      disabled,
    }: {
      label: string;
      status: string;
      onPress: () => void;
      disabled?: boolean;
    }) => (
      <input
        type="checkbox"
        aria-label={label}
        checked={status === 'checked'}
        onChange={onPress}
        disabled={disabled}
      />
    ),
  },
  TextInput: ({
    label,
    value,
    onChangeText,
  }: {
    label: string;
    value: string;
    onChangeText: (value: string) => void;
  }) => (
    <textarea
      aria-label={label}
      value={value}
      onChange={(event) => onChangeText(event.target.value)}
    />
  ),
}));
vi.mock('../components/WorkspaceKit', () => ({
  Pill: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  Action: ({
    children,
    onPress,
    disabled,
  }: {
    children: React.ReactNode;
    onPress: () => void;
    disabled?: boolean;
  }) => (
    <button disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock('../features/contracts/ContractEvidence', () => ({
  ContractEvidence: ({ evidenceId, label }: { evidenceId: string; label: string }) => (
    <div data-testid="private-evidence">
      {label}: {evidenceId}
    </div>
  ),
}));
vi.mock('../features/contracts/moveOut/TenantMoveOutExcessPayment', () => ({
  TenantMoveOutExcessPayment: ({
    chargeId,
    payableAmount,
    name,
  }: {
    chargeId: string;
    payableAmount: string;
    name?: string;
  }) => (
    <div data-testid="excess-payment" data-charge-id={chargeId} data-payable={payableAmount}>
      {name ?? 'Thanh toán quyết toán trả phòng'}
    </div>
  ),
}));

import { TenantMoveOutProposalPanel } from '../features/contracts/moveOut/TenantMoveOutProposalPanel';

afterEach(() => {
  cleanup();
  navigation.go.mockClear();
});

const contractId = '7a6c4943-5c80-4757-bc6e-e75dd0d615d8';
const proposalId = '8e00921b-cc9f-4d46-9192-4fecc963bdf3';
const proposalPath = `/api/v1/contracts/${contractId}/move-out/receivables/proposal`;

it('switches the accepted 20k proposal to completed when the verified server move-out closes', async () => {
  const changed = vi.fn();
  const request = vi.fn<ContractRequest>(async <T,>(path: string): Promise<T> => {
    if (path === proposalPath) return proposal('Accepted') as T;
    if (path === `/api/v1/contracts/${contractId}/move-out`) return { status: 'Completed' } as T;
    throw new Error(`Unexpected API: ${path}`);
  });
  const api = contractClient(
    <T,>(path: string, init?: RequestInit) => request(path, init) as Promise<T>,
  );
  render(<TenantMoveOutProposalPanel api={api} contractId={contractId} onChanged={changed} />);
  expect(await screen.findByText('Trả phòng thành công')).toBeTruthy();
  expect(screen.getByText('Chênh lệch tại thời điểm phát hành')).toBeTruthy();
  expect(screen.getByText('Phí trả phòng đã chốt')).toBeTruthy();
  expect(screen.queryByTestId('excess-payment')).toBeNull();
  expect(screen.queryByText(/Dự kiến cần thanh toán thêm/)).toBeNull();
  // The completion callback runs in a passive effect after the verified
  // completion UI has rendered; wait for that effect rather than racing it.
  await waitFor(() => expect(changed).toHaveBeenCalledOnce());
});

it('shows verified paid status without claiming that the contract has already closed', async () => {
  const changed = vi.fn();
  const paymentChanged = vi.fn();
  const view = { ...proposal('Accepted'), payablePaid: true };
  const api = contractClient(<T,>(path: string) =>
    Promise.resolve((path === proposalPath ? view : { status: 'Inspected' }) as T),
  );
  render(
    <TenantMoveOutProposalPanel
      api={api}
      contractId={contractId}
      onChanged={changed}
      onPaymentStatusChanged={paymentChanged}
    />,
  );
  expect(await screen.findByText('Đã thanh toán')).toBeTruthy();
  expect(screen.getByText('Còn phải thanh toán theo quyết toán')).toBeTruthy();
  expect(screen.queryByTestId('excess-payment')).toBeNull();
  expect(screen.queryByText('Trả phòng thành công')).toBeNull();
  await waitFor(() => expect(paymentChanged).toHaveBeenLastCalledWith(true));
  expect(changed).not.toHaveBeenCalled();
});

it('does not fetch move-out status again if the parent already received Completed from the server', async () => {
  const changed = vi.fn();
  const request = vi.fn<ContractRequest>(async <T,>(path: string): Promise<T> => {
    if (path === proposalPath) return proposal('Accepted') as T;
    throw new Error(`Unexpected API: ${path}`);
  });
  const api = contractClient(
    <T,>(path: string, init?: RequestInit) => request(path, init) as Promise<T>,
  );
  render(
    <TenantMoveOutProposalPanel
      api={api}
      contractId={contractId}
      onChanged={changed}
      moveOutStatus="Completed"
    />,
  );
  expect(await screen.findByText('Phí trả phòng đã chốt')).toBeTruthy();
  expect(request.mock.calls.map(([path]) => path)).toEqual([proposalPath]);
  expect(changed).not.toHaveBeenCalled();
});

function proposal(
  status: 'PendingTenant' | 'Accepted' | 'Disputed' | 'Outdated' = 'PendingTenant',
) {
  return {
    contractId,
    reference: 'inspect-source-v3',
    inspectionId: '1e795e2b-e1c2-49f4-b6aa-c999397d49d9',
    inspectionVersion: 3,
    verifiedDeposit: '3000000',
    availableDeposit: '2800000',
    existingOutstanding: '200000',
    status,
    items: [
      {
        kind: 'RoomCheck',
        roomCheckCode: 'Wall',
        label: 'Tường phòng',
        baseline: 'Tốt',
        observed: 'Trầy xước',
        evidenceIds: ['a-image-id'],
      },
    ],
    latestProposal: {
      id: proposalId,
      items: [
        {
          kind: 'RoomCheck',
          roomCheckCode: 'Wall',
          amount: '3500000',
          reason: 'Sơn lại khu vực bị trầy',
        },
      ],
      verifiedDeposit: '3000000',
      availableDeposit: '2800000',
      existingOutstanding: '200000',
      totalCharges: '3500000',
      signedBalance: '-900000',
      note: 'Đã đối chiếu hiện trạng',
      tenantFeedback:
        status === 'PendingTenant'
          ? null
          : {
              proposalId,
              confirmed: status === 'Accepted',
              reason: '',
              settlement:
                status === 'Accepted'
                  ? ({
                      status: 'Payable',
                      payableAmount: '900000',
                      refundAmount: '0',
                      payableReceivableId: 'a1111111-1111-4111-8111-111111111111' as string | null,
                      createdReceivableIds: [],
                      depositOffsetIds: [],
                    } as MoveOutProposalSettlement)
                  : null,
            },
    },
  };
}

function issuedProposal(status: 'Payable' | 'RefundEligible' | 'PendingOwnerReview') {
  const previous = proposal('Accepted');
  const settlement: MoveOutProposalSettlement = {
    status,
    payableAmount: status === 'Payable' ? '900000' : '0',
    refundAmount: status === 'RefundEligible' ? '150000' : '0',
    payableReceivableId: status === 'Payable' ? 'a1111111-1111-4111-8111-111111111111' : null,
    createdReceivableIds: [],
    depositOffsetIds: [],
  };
  return {
    ...previous,
    status: 'Issued',
    latestProposal: {
      ...previous.latestProposal,
      signedBalance: status === 'RefundEligible' ? '150000' : '-900000',
      tenantFeedback: null,
      issuedSettlement: settlement,
    },
  };
}

it('shows issued charges and QR without Tenant approval or feedback mutation', async () => {
  const request = vi.fn<ContractRequest>(async <T,>(path: string): Promise<T> => {
    if (path === proposalPath) return issuedProposal('Payable') as T;
    if (path.endsWith('/move-out')) return { status: 'PendingSettlement' } as T;
    throw new Error('Unexpected request');
  });
  const api = contractClient(
    <T,>(path: string, init?: RequestInit) => request(path, init) as Promise<T>,
  );
  render(<TenantMoveOutProposalPanel api={api} contractId={contractId} onChanged={vi.fn()} />);
  expect(await screen.findByText('Tường phòng')).toBeTruthy();
  expect(screen.getByText('Sơn lại khu vực bị trầy')).toBeTruthy();
  expect(screen.getByText(/^900.000/)).toBeTruthy();
  expect(screen.queryByText(/−900.000/)).toBeNull();
  expect(screen.getByText(/Khoản phải thu còn nợ/)).toBeTruthy();
  expect(screen.queryByTestId('private-evidence')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Xem chi tiết Tường phòng' }));
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(screen.queryByText('Lúc bàn giao')).toBeNull();
  expect(screen.getByText('Hiện tại')).toBeTruthy();
  expect(screen.getByTestId('private-evidence').textContent).toContain('Ảnh bằng chứng 1');
  fireEvent.click(screen.getByRole('button', { name: 'Đóng' }));
  expect(screen.queryByText('Phí quyết toán')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Tải lại phí quyết toán' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Đồng ý với đề xuất' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Yêu cầu xem xét lại' })).toBeNull();
  expect(screen.getByTestId('excess-payment')).toBeTruthy();
  expect(request.mock.calls.every(([, init]) => init?.method !== 'POST')).toBe(true);
});

it('submits consent once for a pending proposal and shows the server refund outcome', async () => {
  let view = proposal();
  const changed = vi.fn();
  const request = vi.fn<ContractRequest>(
    async <T,>(path: string, init?: RequestInit): Promise<T> => {
      if (path === proposalPath) return view as T;
      if (path.endsWith('/move-out')) return { status: 'PendingSettlement' } as T;
      if (path === `${proposalPath}/tenant-feedback` && init?.method === 'POST') {
        const result = proposal('Accepted');
        result.latestProposal.tenantFeedback!.settlement = {
          status: 'RefundEligible',
          payableAmount: '0',
          refundAmount: '150000',
          payableReceivableId: null,
          createdReceivableIds: [],
          depositOffsetIds: [],
        };
        view = result;
        return result.latestProposal.tenantFeedback as T;
      }
      throw new Error(`Unexpected request ${path}`);
    },
  );
  const api = contractClient(
    <T,>(path: string, init?: RequestInit) => request(path, init) as Promise<T>,
  );
  render(<TenantMoveOutProposalPanel api={api} contractId={contractId} onChanged={changed} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Đồng ý với đề xuất' }));
  const submit = screen.getByRole('button', { name: 'Gửi xác nhận đồng ý' });
  expect((submit as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox', { name: 'Tôi đã xem các khoản thu và đồng ý' }));
  fireEvent.click(submit);
  fireEvent.click(submit);
  await screen.findByRole('button', { name: 'Gửi đơn hoàn tiền' });
  const posts = request.mock.calls.filter(([, init]) => init?.method === 'POST');
  expect(posts).toHaveLength(1);
  expect(JSON.parse(posts[0]![1]!.body as string)).toEqual({
    proposalId,
    expectedReference: 'inspect-source-v3',
    confirmed: true,
    reason: '',
  });
  expect(posts[0]![1]!.headers).toEqual({
    'Idempotency-Key': 'c353627c-64f3-4961-b606-c16455c85369',
  });
  expect(changed).toHaveBeenCalledOnce();
  expect(request.mock.calls.filter(([path]) => path === proposalPath)).toHaveLength(1);
  expect(screen.queryByRole('button', { name: 'Đồng ý với đề xuất' })).toBeNull();
});

it('sends an item-specific dispute with reason and no payment action', async () => {
  let view = proposal();
  const request = vi.fn<ContractRequest>(
    async <T,>(path: string, init?: RequestInit): Promise<T> => {
      if (path === proposalPath) return view as T;
      if (path === `${proposalPath}/tenant-feedback` && init?.method === 'POST') {
        view = proposal('Disputed');
        return view.latestProposal.tenantFeedback as T;
      }
      throw new Error(`Unexpected request ${path}`);
    },
  );
  const api = contractClient(
    <T,>(path: string, init?: RequestInit) => request(path, init) as Promise<T>,
  );
  render(<TenantMoveOutProposalPanel api={api} contractId={contractId} onChanged={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Yêu cầu xem xét lại' }));
  fireEvent.click(screen.getByRole('checkbox', { name: /Tường phòng/ }));
  const submit = screen.getByRole('button', { name: 'Gửi yêu cầu xem xét lại' });
  expect((submit as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByRole('textbox', { name: 'Lý do chưa đồng ý Tường phòng' }), {
    target: { value: 'Đã có vết trầy khi nhận phòng' },
  });
  fireEvent.click(submit);
  await screen.findByText('Đã gửi yêu cầu Owner xem xét lại.');
  const posts = request.mock.calls.filter(([, init]) => init?.method === 'POST');
  expect(posts).toHaveLength(1);
  expect(JSON.parse(posts[0]![1]!.body as string)).toEqual({
    proposalId,
    expectedReference: 'inspect-source-v3',
    confirmed: false,
    reason: '',
    disputedItems: [
      {
        kind: 'RoomCheck',
        assetId: null,
        roomCheckCode: 'Wall',
        accessType: null,
        reason: 'Đã có vết trầy khi nhận phòng',
      },
    ],
  });
  expect(screen.queryByTestId('excess-payment')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Gửi đơn hoàn tiền' })).toBeNull();
});

it('keeps outdated evidence isolated and never offers acceptance or dispute', async () => {
  const api = contractClient(<T,>() => Promise.resolve(proposal('Outdated') as T));
  render(<TenantMoveOutProposalPanel api={api} contractId={contractId} onChanged={vi.fn()} />);
  expect(await screen.findByText(/Đề xuất cũ đã thay đổi/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Đồng ý với đề xuất' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Yêu cầu xem xét lại' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Xem chi tiết Tình trạng phòng' }));
  expect(screen.queryByTestId('private-evidence')).toBeNull();
  expect(screen.queryByTestId('excess-payment')).toBeNull();
});

it('opens prefilled refund directly when Owner issues a refundable balance', async () => {
  const api = contractClient(<T,>(path: string) =>
    Promise.resolve(
      (path === proposalPath
        ? issuedProposal('RefundEligible')
        : { status: 'PendingSettlement' }) as T,
    ),
  );
  render(<TenantMoveOutProposalPanel api={api} contractId={contractId} onChanged={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Gửi đơn hoàn tiền' }));
  expect(navigation.go).toHaveBeenCalledWith('refund-requests', {
    sourceContractId: contractId,
    amount: '150000',
    moveOutProposalId: proposalId,
    reason: 'Đề nghị hoàn cọc theo quyết toán trả phòng.',
  });
  expect(screen.queryByRole('button', { name: 'Đồng ý với đề xuất' })).toBeNull();
});

it('does not offer QR or refund when accepted proposal still needs Owner review', async () => {
  const api = contractClient(<T,>(path: string) => {
    if (path.endsWith('/move-out')) return Promise.resolve({ status: 'Inspected' } as T);
    if (path !== proposalPath) throw new Error(`Unexpected request ${path}`);
    const view = proposal('Accepted');
    view.latestProposal.signedBalance = '150000';
    if (view.latestProposal.tenantFeedback) {
      view.latestProposal.tenantFeedback.settlement = {
        status: 'PendingOwnerReview',
        payableAmount: '0',
        refundAmount: '0',
        payableReceivableId: null,
        createdReceivableIds: [],
        depositOffsetIds: [],
      };
    }
    return Promise.resolve(view as T);
  });
  render(<TenantMoveOutProposalPanel api={api} contractId={contractId} onChanged={vi.fn()} />);
  expect(await screen.findByText('Đang chờ đối chiếu quyết toán')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Gửi đơn hoàn tiền' })).toBeNull();
  expect(screen.queryByTestId('excess-payment')).toBeNull();
});

it.each(['Accepted', 'Outdated'] as const)(
  'never auto-reconciles a historical proposal marked %s',
  async (status) => {
    const posts = vi.fn();
    const api = contractClient(<T,>(path: string, init?: RequestInit) => {
      if (init?.method === 'POST') posts();
      if (path.endsWith('/move-out')) return Promise.resolve({ status: 'PendingSettlement' } as T);
      const view = proposal(status);
      if (view.latestProposal.tenantFeedback) {
        view.latestProposal.tenantFeedback.confirmed = true;
        view.latestProposal.tenantFeedback.settlement = {
          status: 'PendingOwnerReview',
          payableAmount: '0',
          refundAmount: '0',
          payableReceivableId: null,
          createdReceivableIds: [],
          depositOffsetIds: [],
          reason: 'owner_confirmed_inspection_required',
        };
      }
      return Promise.resolve(view as T);
    });
    render(<TenantMoveOutProposalPanel api={api} contractId={contractId} onChanged={vi.fn()} />);
    expect(
      await screen.findByText(
        status === 'Accepted' ? 'Đang chờ đối chiếu quyết toán' : /Đề xuất cũ đã thay đổi/,
      ),
    ).toBeTruthy();
    expect(posts).not.toHaveBeenCalled();
    expect(screen.queryByTestId('excess-payment')).toBeNull();
  },
);

it.each([
  'verified_staff_final_inspection_required',
  'existing_obligations_require_owner_review',
  'multiple_payable_obligations_require_review',
  'owner_verified_item_evidence_required',
])('does not auto-reconcile a genuine finance or evidence blocker: %s', async (reason) => {
  const reconciles = vi.fn();
  const api = contractClient(<T,>(path: string) => {
    if (path === `${proposalPath}/reconcile`) {
      reconciles();
      return Promise.reject(new Error('Must not reconcile'));
    }
    const view = proposal('Accepted');
    if (view.latestProposal.tenantFeedback) {
      view.latestProposal.tenantFeedback.settlement = {
        status: 'PendingOwnerReview',
        payableAmount: '0',
        refundAmount: '0',
        payableReceivableId: null,
        createdReceivableIds: [],
        depositOffsetIds: [],
        reason,
      };
    }
    return Promise.resolve(view as T);
  });
  render(<TenantMoveOutProposalPanel api={api} contractId={contractId} onChanged={vi.fn()} />);
  expect(await screen.findByText('Đang chờ đối chiếu quyết toán')).toBeTruthy();
  expect(reconciles).not.toHaveBeenCalled();
  expect(screen.queryByTestId('excess-payment')).toBeNull();
});

it('does not attempt legacy reconciliation on repeated renders', async () => {
  const attempts = vi.fn();
  const api = contractClient(<T,>(path: string, init?: RequestInit) => {
    if (init?.method === 'POST') attempts();
    if (path.endsWith('/move-out')) return Promise.resolve({ status: 'PendingSettlement' } as T);
    return Promise.resolve(issuedProposal('PendingOwnerReview') as T);
  });
  const changed = vi.fn();
  const { rerender } = render(
    <TenantMoveOutProposalPanel api={api} contractId={contractId} onChanged={changed} />,
  );
  expect(await screen.findByText('Đang chờ đối chiếu quyết toán')).toBeTruthy();
  rerender(<TenantMoveOutProposalPanel api={api} contractId={contractId} onChanged={changed} />);
  expect(attempts).not.toHaveBeenCalled();
  expect(changed).not.toHaveBeenCalled();
});

it('shows zero available deposit only for a full server-quoted forfeiture and keeps cash payable positive', async () => {
  const view = proposal();
  const earlyTermination = {
    ...view,
    latestProposal: {
      ...view.latestProposal,
      availableDeposit: '2800000.00',
      totalCharges: '3055500',
      signedBalance: '-255500',
      items: [],
      automaticCharges: [
        {
          kind: 'EarlyTerminationDeposit',
          code: 'EarlyTerminationDeposit',
          name: 'Giữ cọc trước hạn',
          amount: '2800000',
        },
        {
          kind: 'FinalUtility',
          code: 'Electricity',
          name: 'Tiền điện',
          amount: '255500',
          previousReading: '1000.0000',
          confirmedReading: '1013.0000',
          quantity: '13.0000',
        },
      ],
    },
  };
  const api = contractClient(<T,>() => Promise.resolve(earlyTermination as T));
  render(<TenantMoveOutProposalPanel api={api} contractId={contractId} onChanged={vi.fn()} />);
  expect(await screen.findByText('Các khoản thu (2)')).toBeTruthy();
  const depositRow = screen.getByText('Cọc còn khả dụng').parentElement!;
  expect(within(depositRow).getByText(/^0\s*₫$/)).toBeTruthy();
  expect(screen.getByText(/Cọc bị trừ do chấm dứt sớm: 2.800.000/)).toBeTruthy();
  expect(screen.getByText('Khoản thu trên đã bao gồm phần cọc bị giữ.')).toBeTruthy();
  expect(screen.queryByText(/−255.500/)).toBeNull();
  expect(screen.queryByText('Không có khoản thu bổ sung từ kiểm tra trả phòng.')).toBeNull();
  expect(screen.getByText('Chỉ số: 1.000 → 1.013 · Tiêu thụ: 13')).toBeTruthy();
});

it('renders one aggregate payment link from the persisted consent response without waiting for a proposal GET', async () => {
  const accepted = proposal('Accepted');
  const id = 'aggregate-charge-id';
  const feedback = accepted.latestProposal.tenantFeedback!;
  feedback.settlement!.payableReceivableId = id;
  feedback.settlement!.payableReceivables = [
    { id, amount: '900000', name: 'Quyết toán trả phòng' },
  ];
  const request = vi.fn<ContractRequest>(
    async <T,>(path: string, init?: RequestInit): Promise<T> => {
      if (path === proposalPath) return proposal() as T;
      if (path === `${proposalPath}/tenant-feedback` && init?.method === 'POST')
        return feedback as T;
      if (path.endsWith('/move-out')) return { status: 'PendingSettlement' } as T;
      throw new Error(`Unexpected request ${path}`);
    },
  );
  const api = contractClient(
    <T,>(path: string, init?: RequestInit) => request(path, init) as Promise<T>,
  );
  render(<TenantMoveOutProposalPanel api={api} contractId={contractId} onChanged={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Đồng ý với đề xuất' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Tôi đã xem các khoản thu và đồng ý' }));
  fireEvent.click(screen.getByRole('button', { name: 'Gửi xác nhận đồng ý' }));
  const card = await screen.findByTestId('excess-payment');
  expect(card.getAttribute('data-charge-id')).toBe(id);
  expect(card.getAttribute('data-payable')).toBe('900000');
  expect(screen.getAllByTestId('excess-payment')).toHaveLength(1);
  expect(screen.getByText('Tường phòng')).toBeTruthy();
  expect(request.mock.calls.filter(([path]) => path === proposalPath)).toHaveLength(1);
  expect(request.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
});

it('keeps legacy multiple payment links separate and clearly identifies separate transfers', async () => {
  const accepted = proposal('Accepted');
  accepted.latestProposal.tenantFeedback!.settlement!.payableReceivables = [
    { id: 'old-electricity', amount: '500000', name: 'Tiền điện' },
    { id: 'old-water', amount: '400000', name: 'Tiền nước' },
  ];
  const api = contractClient(<T,>(path: string) =>
    Promise.resolve((path === proposalPath ? accepted : { status: 'PendingSettlement' }) as T),
  );
  render(<TenantMoveOutProposalPanel api={api} contractId={contractId} onChanged={vi.fn()} />);
  const cards = await screen.findAllByTestId('excess-payment');
  expect(cards.map((card) => card.getAttribute('data-charge-id'))).toEqual([
    'old-electricity',
    'old-water',
  ]);
  expect(cards.map((card) => card.getAttribute('data-payable'))).toEqual(['500000', '400000']);
  expect(screen.getByText(/Mỗi khoản có thông tin chuyển khoản riêng/)).toBeTruthy();
});

it('does not replace persisted feedback with a pending quote read that started before the mutation completed', async () => {
  vi.useFakeTimers();
  try {
    let resolveRead: (value: unknown) => void = () => {};
    let resolvePost: (value: unknown) => void = () => {};
    let reads = 0;
    const request = vi.fn<ContractRequest>(<T,>(path: string, init?: RequestInit): Promise<T> => {
      if (path === proposalPath) {
        reads++;
        if (reads === 1) return Promise.resolve(proposal() as T);
        return new Promise<T>((resolve) => {
          resolveRead = (value) => resolve(value as T);
        });
      }
      if (path === `${proposalPath}/tenant-feedback` && init?.method === 'POST') {
        return new Promise<T>((resolve) => {
          resolvePost = (value) => resolve(value as T);
        });
      }
      return Promise.resolve({ status: 'PendingSettlement' } as T);
    });
    const api = contractClient(
      <T,>(path: string, init?: RequestInit) => request(path, init) as Promise<T>,
    );
    await act(async () => {
      render(<TenantMoveOutProposalPanel api={api} contractId={contractId} onChanged={vi.fn()} />);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Đồng ý với đề xuất' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Tôi đã xem các khoản thu và đồng ý' }));
    fireEvent.click(screen.getByRole('button', { name: 'Gửi xác nhận đồng ý' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(reads).toBe(2);
    await act(async () => {
      resolvePost(proposal('Accepted').latestProposal.tenantFeedback);
    });
    expect(screen.getByTestId('excess-payment')).toBeTruthy();
    await act(async () => {
      resolveRead(proposal());
    });
    expect(screen.getByTestId('excess-payment')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Đồng ý với đề xuất' })).toBeNull();
  } finally {
    cleanup();
    vi.useRealTimers();
  }
});

it('preserves the verified available deposit when no retention is quoted', async () => {
  const api = contractClient(<T,>() => Promise.resolve(proposal() as T));
  render(<TenantMoveOutProposalPanel api={api} contractId={contractId} onChanged={vi.fn()} />);
  const depositRow = (await screen.findByText('Cọc còn khả dụng')).parentElement!;
  expect(within(depositRow).getByText(/^2.800.000/)).toBeTruthy();
  expect(screen.queryByText(/Cọc bị trừ do chấm dứt sớm/)).toBeNull();
});

it('rechecks the server after a timeout without replaying a committed feedback mutation', async () => {
  let view = proposal();
  const request = vi.fn<ContractRequest>(
    async <T,>(path: string, init?: RequestInit): Promise<T> => {
      if (path === proposalPath) return view as T;
      if (path === `${proposalPath}/tenant-feedback` && init?.method === 'POST') {
        view = proposal('Accepted');
        throw { status: 0, code: 'request_timeout' };
      }
      if (path.endsWith('/move-out')) return { status: 'PendingSettlement' } as T;
      throw new Error(`Unexpected request ${path}`);
    },
  );
  const api = contractClient(
    <T,>(path: string, init?: RequestInit) => request(path, init) as Promise<T>,
  );
  render(<TenantMoveOutProposalPanel api={api} contractId={contractId} onChanged={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Đồng ý với đề xuất' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Tôi đã xem các khoản thu và đồng ý' }));
  fireEvent.click(screen.getByRole('button', { name: 'Gửi xác nhận đồng ý' }));
  expect(await screen.findByTestId('excess-payment')).toBeTruthy();
  expect(request.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  expect(screen.queryByRole('button', { name: 'Gửi xác nhận đồng ý' })).toBeNull();
});
