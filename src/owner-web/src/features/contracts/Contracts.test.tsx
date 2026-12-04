import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import {
  businessToday,
  contractActions,
  contractError,
  contractClient,
  actionPayload,
  mutationKeys,
  holdingDraftPayload,
  type ContractRequest,
  type ContractView,
  type MoveOut,
} from '../../../../../packages/client-core/src/contracts';
import { theme } from '../../theme/theme';
import { ContractDetailPanel } from './components/detail/ContractDetailPanel';
import { ContractActionDialog } from './components/detail/ContractActionDialog';
import { useContractDetail } from '../../../../../packages/client-core/src/useContractDetail';
vi.mock('./components/settlement/DepositReceiptPanel', () => ({
  DepositReceiptPanel: () => <div>Deposit receipt workflow</div>,
}));
vi.mock('./components/settlement/HoldingDepositPanel', () => ({
  HoldingDepositPanel: () => <div>Holding deposit workflow</div>,
}));

const owner = '00000000-0000-0000-0000-000000000001',
  tenant = '00000000-0000-0000-0000-000000000002',
  id = '00000000-0000-0000-0000-000000000003';
it('sends a trimmed representative search with existing list filters and omits blank search', async () => {
  const request = vi.fn(async (path: string) => {
    expect(path).toMatch(/^\/api\/v1\/contracts\?/);
    return { items: [], page: 2, pageSize: 10, totalCount: 0 };
  });
  const api = contractClient(request as ContractRequest);
  await api.list(2, 'Active', id, undefined, 'Main', 10, '  Nguyễn & thử  ');
  const path = String(request.mock.calls[0]?.[0]);
  expect(new URL(path, 'https://example.test').searchParams).toEqual(
    new URLSearchParams({
      page: '2',
      pageSize: '10',
      status: 'Active',
      locationId: id,
      kind: 'Main',
      search: 'Nguyễn & thử',
    }),
  );
  await api.list(2, '', '', undefined, '', 10, '   ');
  expect(String(request.mock.calls[1]?.[0])).toBe('/api/v1/contracts?page=2&pageSize=10');
});
it('creates Holding payload without requiring Main rent and preserves the expiry timezone', () => {
  const body = holdingDraftPayload(
    {
      roomId: id,
      ownerSignerId: owner,
      tenantUserId: tenant,
      representativeResidentId: id,
      startDate: '2026-11-10',
      endDate: '2027-11-10',
      terms: 'Synthetic holding terms',
      requiredDeposit: '1000000',
      expiresAt: '2026-11-12T09:00',
      reservedCapacity: '2',
    },
    [id],
  );
  expect(body).toMatchObject({
    holdingDeposit: '1000000',
    expiresAt: '2026-11-12T02:00:00.000Z',
    reservedCapacity: 2,
  });
  expect(body).not.toHaveProperty('monthlyRent');
  expect(body).not.toHaveProperty('holdingContractId');
});
const draft: ContractView = {
  id,
  roomId: id,
  locationId: id,
  kind: 'Main',
  status: 'PendingActivation',
  startDate: '2026-10-01',
  endDate: '2027-10-01',
  monthlyRent: '999999999999999999',
  requiredDeposit: '3000000',
  terms: 'Điều khoản tổng hợp kiểm thử',
  previousContractId: null,
  residentIds: [id],
  signatures: [
    { id: owner, signerUserId: owner, status: 'Signed', signedAt: '2026-10-30T02:00:00Z' },
    { id: tenant, signerUserId: tenant, status: 'Signed', signedAt: '2026-10-30T02:30:00Z' },
  ],
  activatedAt: null,
  ownerSignerId: owner,
  tenantUserId: tenant,
  representativeResidentId: id,
  holdingContractId: null,
  appliedHoldingDeposit: '0',
};

it('keeps shared Tenant and Staff move-out actions separate from the Owner Web initiation', () => {
  const active = { ...draft, status: 'Active', endDate: '2100-12-31' } as ContractView;
  const ownerAction = contractActions(active, null, 'Owner', owner).find(
    (a) => a.operation === 'expiry-move-out',
  );
  expect(ownerAction).toBeUndefined();
  expect(contractActions(active, null, 'Staff', owner).map((a) => a.operation)).toContain(
    'forced-move-out',
  );
  expect(contractActions(active, null, 'Tenant', tenant).map((a) => a.operation)).toContain(
    'termination-requests',
  );
});

it('keeps new deposit verification off closed contracts and explains excess without changing the receipt', () => {
  for (const status of [
    'Terminated',
    'Superseded',
    'Cancelled',
    'Expired',
    'Converted',
    'Applied',
  ]) {
    expect(
      contractActions({ ...draft, status }, null, 'Owner', owner).map((a) => a.operation),
    ).not.toContain('deposit-verifications');
  }
  expect(
    contractError({ status: 409, code: 'main_deposit_excess_requires_manual_review' }),
  ).toContain('không sửa số tiền sao kê');
});

it('keeps Holding actions separate from Main activation, renewal and move-out', () => {
  const holding = {
    ...draft,
    kind: 'Holding',
    status: 'PendingActivation',
    approvedAt: '2026-01-01T00:00:00Z',
    holdingExpiresAt: '2099-01-01T00:00:00Z',
  };
  const operations = contractActions(holding, null, 'Owner', owner).map((x) => x.operation);
  expect(operations).not.toContain('holding-activation');
  expect(operations).not.toContain('activate');
  expect(operations).not.toContain('renewals');
  expect(
    contractActions({ ...holding, status: 'Active' }, null, 'Owner', owner).map((x) => x.operation),
  ).toContain('holding-conversion');
  expect(
    contractActions({ ...holding, status: 'Active' }, null, 'Owner', owner).map((x) => x.operation),
  ).not.toContain('expiry-move-out');
  expect(contractActions(holding, null, 'Staff', tenant).map((x) => x.operation)).not.toContain(
    'holding-activation',
  );
});
it('does not offer conversion or activation for an expired Holding', () => {
  const holding = {
    ...draft,
    kind: 'Holding',
    status: 'Active',
    holdingExpiresAt: '2000-01-01T00:00:00Z',
  };
  expect(contractActions(holding, null, 'Owner', owner).map((x) => x.operation)).not.toContain(
    'holding-conversion',
  );
});

it('uses a separate simulated action without a certificate and permits the second signer after a simulation', () => {
  const demo = {
    ...draft,
    status: 'PendingSigning',
    isDevelopmentDemo: true,
    signatures: [
      { id: owner, signerUserId: owner, status: 'Simulated', signedAt: '2026-10-30T02:00:00Z' },
    ],
  };
  const signing = contractActions(demo, null, 'Tenant', tenant).find(
    (a) => a.operation === 'signing',
  )!;
  expect(signing.label).toContain('Mô phỏng');
  expect(signing.fields).toEqual([]);
  expect(actionPayload(signing, {}, demo)).toEqual({
    certificateId: '00000000-0000-0000-0000-000000000000',
  });
  expect(
    contractActions(demo, null, 'Staff', tenant).some((a) => a.operation.startsWith('signing')),
  ).toBe(false);
  expect(contractActions(demo, null, 'Owner', owner).some((a) => a.operation === 'signing')).toBe(
    false,
  );
});
function mount(element: React.ReactNode) {
  const query = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <ThemeProvider theme={theme}>
      <QueryClientProvider client={query}>{element}</QueryClientProvider>
    </ThemeProvider>,
  );
}
function setup(c = draft, ready = false, m: MoveOut | null = null) {
  const request = vi.fn<ContractRequest>();
  request.mockImplementation(async <T,>(path: string, init?: RequestInit): Promise<T> => {
    let result: unknown;
    if (init?.method === 'POST') throw { status: 503 };
    if (path.endsWith('/internal-signing'))
      result = {
        invitations: [],
        tenantAcceptedAt: null,
        ownerAcceptedAt: null,
        canContinue: false,
      };
    else if (path.endsWith('/signing-methods'))
      result = { methods: ['OWNER_SESSION'], default: 'OWNER_SESSION' };
    else if (path.startsWith('/api/v1/operating-policies')) result = [];
    else if (path.endsWith('/agreed-operating-policy'))
      result = { status: 'NotRecorded', policy: null };
    else if (path.endsWith('/activation-readiness'))
      result = {
        ready,
        verifiedDeposit: ready ? '3000000' : '1000000',
        remainingDeposit: ready ? '0' : '2000000',
        blockers: ready ? [] : ['security_deposit_insufficient'],
      };
    else if (path.endsWith('/move-out/settlement-history'))
      result = [
        {
          id,
          decision: 'Đã kiểm tra, còn chờ dữ liệu đối chiếu',
          settled: false,
          reviewedByUserId: owner,
          reviewedAt: '2026-10-30T03:00:00Z',
        },
      ];
    else if (path.endsWith('/move-out')) {
      if (!m) throw { status: 404 };
      result = m;
    } else if (
      [
        '/previews',
        '/deposit-verifications',
        '/history',
        '/handover/history',
        '/handover/documents',
        '/versions',
        '/inspections',
      ].some((s) => path.endsWith(s))
    )
      result = [];
    else if (path.endsWith('/handover') || path.endsWith('/handover/draft')) throw { status: 404 };
    else if (path.endsWith('/inspection-preparation'))
      result = { baseline: null, finalReadings: [], otherTenantsRemain: false };
    else if (path.endsWith('/settlement-summary'))
      result = {
        verifiedSecurityDeposit: '0',
        appliedHoldingDeposit: '0',
        contractSpecificOutstanding: null,
        approvedFinalCharges: null,
        approvedDeductions: null,
        refundAmount: null,
        invoices: [],
        unresolvedItems: ['confirmed_handover_baseline_required'],
        otherActiveContracts: false,
        resolved: false,
        reference: 'BH40-TEST',
        transferVerificationStatus: 'PendingReview',
      };
    else result = c;
    return result as T;
  });
  return {
    request,
    api: contractClient(
      <T,>(path: string, init?: RequestInit, type?: 'json' | 'blob' | 'bytes') =>
        request(path, init, type) as Promise<T>,
    ),
  };
}
it('shows current room advance rent through an Active legacy MAIN without initial-payment flag', async () => {
  const { api, request } = setup(
    { ...draft, status: 'Active', initialPaymentRequired: false },
    true,
  );
  const original = request.getMockImplementation()!;
  request.mockImplementation(async (path, init, type) => {
    if (path.endsWith('/initial-payment'))
      return {
        advanceRent: {
          requestedPeriods: 3,
          paidPeriods: 3,
          registrationAllowed: false,
          maxPeriods: 3,
          mandatoryAmount: '0',
          optionalAmount: '6000000',
          totalAmount: '6000000',
          receivedAmount: '6000000',
          unusedAmount: '6000000',
          status: 'FUNDED',
          periods: [
            {
              startDate: '2026-12-01',
              endDate: '2026-12-31',
              amount: '3000000',
              status: 'AVAILABLE',
            },
          ],
        },
      } as never;
    return original(path, init, type);
  });
  mount(
    <ContractDetailPanel api={api} id={id} actorId={owner} locationId={id} onChanged={vi.fn()} />,
  );
  fireEvent.click(await screen.findByRole('tab', { name: 'Thanh toán' }));
  await screen.findByText('Tiền thuê chưa sử dụng');
  expect(screen.getByText('01/12/2026 – 31/12/2026')).toBeVisible();
  expect(request.mock.calls.some(([path]) => path.endsWith('/initial-payment'))).toBe(true);
});
it.each([
  ['initial_payment_not_enabled_for_contract', 'Chưa có các kỳ tiền thuê trả trước.'],
  [
    'shared_initial_payment_requires_review',
    'Dữ liệu đã thay đổi hoặc chưa đủ điều kiện. Hãy tải lại trước khi thử lại.',
  ],
])('handles an optional legacy room advance probe safely (%s)', async (code, expected) => {
  const { api, request } = setup(
    { ...draft, status: 'Active', initialPaymentRequired: false },
    true,
  );
  const original = request.getMockImplementation()!;
  request.mockImplementation(async (path, init, type) => {
    if (path.endsWith('/initial-payment')) throw { status: 409, code };
    return original(path, init, type);
  });
  mount(
    <ContractDetailPanel api={api} id={id} actorId={owner} locationId={id} onChanged={vi.fn()} />,
  );
  fireEvent.click(await screen.findByRole('tab', { name: 'Thanh toán' }));
  await screen.findByText((content) => content.startsWith(expected));
  if (code === 'shared_initial_payment_requires_review')
    expect(screen.getByRole('alert')).toHaveTextContent(expected);
});
it('opens the Owner forced return form and submits a single request for approval', async () => {
  const { api, request } = setup({ ...draft, status: 'Active', endDate: '2100-12-31' });
  const original = request.getMockImplementation()!;
  request.mockImplementation(async (path, init, type) => {
    if (path.endsWith('/owner-move-out') && init?.method === 'POST')
      return { id, status: 'Requested', isForced: true } as never;
    return original(path, init, type);
  });
  mount(
    <MemoryRouter>
      <ContractDetailPanel api={api} id={id} actorId={owner} locationId={id} onChanged={vi.fn()} />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole('button', { name: /^Trả phòng$/ }));
  const submit = screen.getByRole('button', { name: 'Gửi yêu cầu trả phòng' });
  expect(screen.queryByLabelText('Ngày bàn giao trả phòng')).toBeNull();
  fireEvent.click(submit);
  expect(request.mock.calls.filter(([path]) => path.endsWith('/owner-move-out'))).toHaveLength(0);
  fireEvent.change(screen.getByLabelText('Lý do'), { target: { value: '  Kiểm thử trả phòng  ' } });
  fireEvent.click(submit);
  fireEvent.click(submit);
  expect(
    await screen.findByText('Đã gửi yêu cầu trả phòng bắt buộc. Chờ phê duyệt.'),
  ).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /^Trả phòng$/ })).toBeNull();
  const calls = request.mock.calls.filter(([path]) => path.endsWith('/owner-move-out'));
  expect(calls).toHaveLength(1);
  expect(JSON.parse(String(calls[0][1]?.body))).toEqual({
    proposedDate: businessToday(),
    reason: 'Kiểm thử trả phòng',
  });
  expect(new Headers(calls[0][1]?.headers).get('Idempotency-Key')).toBeTruthy();
});

it('shows frozen contract charges instead of fetching mutable room rates', async () => {
  const { api, request } = setup({
    ...draft,
    priceLockedAt: '2026-10-01T00:00:00Z',
    agreedCharges: [
      {
        policyId: id,
        chargeCode: 'WATER',
        category: 2,
        method: 1,
        rate: '15000',
        name: 'Nước đã chốt',
        effectiveFrom: '2026-10-01',
        effectiveTo: null,
        version: 1,
      },
      {
        policyId: id,
        chargeCode: 'INTERNET',
        category: 3,
        method: 0,
        rate: '100000',
        name: 'Internet đã chốt',
        effectiveFrom: '2026-10-01',
        effectiveTo: null,
        version: 1,
      },
    ],
  });
  mount(
    <ContractDetailPanel api={api} id={id} actorId={owner} locationId={id} onChanged={vi.fn()} />,
  );
  fireEvent.click(await screen.findByRole('tab', { name: 'Hợp đồng' }));
  fireEvent.click(screen.getByRole('button', { name: 'Giá & phí theo hợp đồng' }));
  expect(await screen.findByText('Nước đã chốt · WATER')).toBeInTheDocument();
  expect(screen.getByText('15.000 đ/m³')).toBeInTheDocument();
  expect(screen.getByText('100.000 đ/tháng')).toBeInTheDocument();
  expect(request.mock.calls.every(([path]) => !path.includes('/prices?'))).toBe(true);
});

it('shows Holding activation blockers and the Owner signing form in their tabs without waiting for Tenant', async () => {
  const c: ContractView = {
    ...draft,
    kind: 'Holding',
    status: 'PendingSigning',
    signatures: [],
    signingMode: 'INTERNAL_OTP_DRAWN',
    isDevelopmentDemo: false,
    approvedAt: null,
    snapshotHash: 'reviewed-holding',
  };
  const { api } = setup(c);
  mount(
    <ContractDetailPanel api={api} id={id} actorId={owner} locationId={id} onChanged={vi.fn()} />,
  );
  expect(await screen.findByText('Tiền cọc đã xác minh chưa đủ.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: 'Hợp đồng' }));
  expect(await screen.findByRole('button', { name: 'Ký hợp đồng' })).toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: 'Ký hợp đồng' })).toHaveLength(1);
  expect(screen.queryByRole('button', { name: 'Phê duyệt hợp đồng giữ chỗ' })).toBeNull();
});
it('shows backend blockers and exact VND, and keeps activation disabled for insufficient verified deposit', async () => {
  const { api, request } = setup();
  mount(
    <ContractDetailPanel api={api} id={id} actorId={owner} locationId={id} onChanged={vi.fn()} />,
  );
  expect(await screen.findByText('Tiền cọc đã xác minh chưa đủ.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Kích hoạt hợp đồng' })).not.toBeInTheDocument();
  expect(screen.getByText('999.999.999.999.999.999 ₫')).toBeInTheDocument();
  expect(request.mock.calls.every(([, init]) => init?.method !== 'POST')).toBe(true);
});
it('shows automatic activation readiness without a manual mutation', async () => {
  const { api, request } = setup(draft, true);
  const changed = vi.fn();
  api.mutate = vi.fn().mockResolvedValue({ ...draft, status: 'Active' });
  mount(
    <ContractDetailPanel api={api} id={id} actorId={owner} locationId={id} onChanged={changed} />,
  );
  await screen.findByText('Đủ điều kiện. Hệ thống đang tự động cập nhật trạng thái hợp đồng.');
  expect(screen.queryByRole('button', { name: 'Kích hoạt hợp đồng' })).not.toBeInTheDocument();
  expect(api.mutate).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalled();
});
it('requires an explicit Holding cancellation cause and confirmation before sending a financial decision', async () => {
  const holding: ContractView = { ...draft, kind: 'Holding' };
  const { api } = setup(holding);
  const mutation = vi.fn().mockRejectedValue({ status: 503 });
  api.mutate = mutation;
  const cancellation = contractActions(holding, null, 'Owner', owner).find(
    (a) => a.operation === 'holding-cancellation',
  )!;
  mount(
    <ContractActionDialog
      api={api}
      contract={holding}
      action={cancellation}
      keys={mutationKeys(() => owner)}
      actorId={owner}
      onClose={vi.fn()}
      onSuccess={vi.fn()}
    />,
  );
  fireEvent.change(screen.getByLabelText('Lý do hủy'), {
    target: { value: 'Synthetic Tenant request verified' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận' }));
  await screen.findByText('Chọn nguyên nhân hủy và xác nhận đã đối chiếu trách nhiệm về cọc.');
  expect(mutation).not.toHaveBeenCalled();
  fireEvent.mouseDown(screen.getByLabelText('Nguyên nhân hủy giữ chỗ'));
  fireEvent.click(await screen.findByRole('option', { name: 'Tenant tự nguyện hủy — mất cọc' }));
  fireEvent.click(
    screen.getByLabelText(
      'Tôi đã đối chiếu nguyên nhân hủy, người yêu cầu và trách nhiệm xử lý cọc',
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận' }));
  await waitFor(() => expect(mutation).toHaveBeenCalledTimes(1));
  expect(mutation.mock.calls[0][2]).toMatchObject({
    cause: 0,
    humanConfirmed: true,
    reason: 'Synthetic Tenant request verified',
  });
  fireEvent.change(screen.getByLabelText('Lý do hủy'), { target: { value: 'Updated evidence' } });
  expect(
    screen.getByLabelText(
      'Tôi đã đối chiếu nguyên nhân hủy, người yêu cầu và trách nhiệm xử lý cọc',
    ),
  ).not.toBeChecked();
});
it('validates deposit input and retains its idempotency key after network uncertainty, without reporting success', async () => {
  const { api } = setup();
  const mutation = vi.fn().mockRejectedValue({ status: 0 });
  api.mutate = mutation;
  const action = contractActions(draft, null, 'Owner', owner).find(
    (a) => a.operation === 'deposit-verifications',
  )!;
  const success = vi.fn();
  mount(
    <ContractActionDialog
      api={api}
      contract={draft}
      action={action}
      keys={mutationKeys(() => owner)}
      actorId={owner}
      onClose={vi.fn()}
      onSuccess={success}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận' }));
  expect(await screen.findByText('Nội dung bắt buộc, tối đa 150 ký tự.')).toBeInTheDocument();
  expect(mutation).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Mã giao dịch trên sao kê'), {
    target: { value: 'SYNTHETIC-BANK-001' },
  });
  fireEvent.change(screen.getByLabelText('Số tiền cọc đã nhận (VND)'), {
    target: { value: '1000000.5' },
  });
  fireEvent.change(screen.getByLabelText('Căn cứ đối chiếu sao kê'), {
    target: { value: 'Sao kê tổng hợp kiểm thử' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận' }));
  expect(
    await screen.findByText('Nhập số nguyên VND hợp lệ, tối đa 18 chữ số.'),
  ).toBeInTheDocument();
  expect(mutation).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Số tiền cọc đã nhận (VND)'), {
    target: { value: '1000000' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận' }));
  await screen.findByText(/Kết quả thao tác chưa được xác nhận/);
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận' }));
  await waitFor(() => expect(mutation).toHaveBeenCalledTimes(2));
  expect(mutation.mock.calls[0]).toEqual(mutation.mock.calls[1]);
  expect(success).not.toHaveBeenCalled();
});
it('links a pending request to the dedicated review without rendering settlement or inline approval', async () => {
  const moveOut: MoveOut = {
    id,
    status: 'Requested',
    proposedDate: '2026-11-24',
    reason: 'Lý do kiểm thử',
    inspectionScheduledAt: null,
    pendingReason: '',
    inspectionNotes: null,
    inspectedAt: null,
    electricityReadingId: null,
    waterReadingId: null,
    evidenceIds: [],
  };
  const { api } = setup({ ...draft, status: 'Active' }, false, moveOut);
  mount(
    <ContractDetailPanel api={api} id={id} actorId={owner} locationId={id} onChanged={vi.fn()} />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Thao tác khác' }));
  expect(
    await screen.findByRole('menuitem', { name: 'Xét duyệt yêu cầu kết thúc' }),
  ).toHaveAttribute('href', `/contracts/${id}/termination-review`);
  expect(screen.queryByRole('button', { name: 'Duyệt yêu cầu trả phòng' })).not.toBeInTheDocument();
  expect(screen.queryByText('Lịch sử xem xét quyết toán')).not.toBeInTheDocument();
});
it('keeps settlement pending with visible history and does not offer room release', async () => {
  const m: MoveOut = {
    id,
    status: 'PendingSettlement',
    proposedDate: '2026-10-30',
    reason: 'Lý do kiểm thử',
    inspectionScheduledAt: '2026-10-30T03:00:00Z',
    pendingReason: 'financial_ledger_and_deposit_policy',
    inspectionNotes: 'Hiện trạng kiểm thử',
    inspectedAt: '2026-10-30T03:00:00Z',
    electricityReadingId: owner,
    waterReadingId: tenant,
    evidenceIds: [],
  };
  const { api } = setup({ ...draft, status: 'Active' }, false, m);
  mount(
    <ContractDetailPanel api={api} id={id} actorId={owner} locationId={id} onChanged={vi.fn()} />,
  );
  fireEvent.click(await screen.findByRole('tab', { name: 'Lịch sử' }));
  expect(
    await screen.findByText(/Chờ đối chiếu nghĩa vụ, cọc và giao dịch thực tế/),
  ).toBeInTheDocument();
  expect(screen.getByText('Đã kiểm tra, còn chờ dữ liệu đối chiếu')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Hoàn tất trả phòng' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Lưu biên bản trả phòng' })).not.toBeInTheDocument();
});
it('shows signing service unavailability and never marks demo signing successful from a failed request', async () => {
  const c = { ...draft, status: 'Draft', signatures: [], isDevelopmentDemo: true };
  const { api } = setup(c);
  const action = contractActions(c, null, 'Owner', owner).find((a) => a.operation === 'signing')!,
    success = vi.fn();
  mount(
    <ContractActionDialog
      api={api}
      contract={c}
      action={action}
      keys={mutationKeys(() => owner)}
      actorId={owner}
      onClose={vi.fn()}
      onSuccess={success}
    />,
  );
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận' }));
  expect(
    await screen.findByText(/Dịch vụ ký hoặc thành phần xử lý chưa sẵn sàng/),
  ).toBeInTheDocument();
  expect(success).not.toHaveBeenCalled();
});

it('never requests Owner/Tenant financial endpoints from a Staff detail view', async () => {
  const m: MoveOut = {
    id,
    status: 'Approved',
    proposedDate: '2026-10-30',
    reason: 'Tổng hợp kiểm thử',
    inspectionScheduledAt: null,
    pendingReason: '',
    inspectionNotes: null,
    inspectedAt: null,
    electricityReadingId: null,
    waterReadingId: null,
    evidenceIds: [],
  };
  const { api, request } = setup({ ...draft, status: 'Active' }, false, m);
  const { result } = renderHook(() => useContractDetail(api, id, 'Staff'));
  await waitFor(() => expect(result.current.data?.contract.id).toBe(id));
  expect(request.mock.calls.map(([path]) => path)).toEqual([
    `/api/v1/contracts/${id}`,
    `/api/v1/contracts/${id}/move-out`,
  ]);
  expect(result.current.data?.readiness).toBeNull();
  expect(result.current.data?.history).toEqual([]);
});

it('discards an aborted lookup when the user switches contract before its response arrives', async () => {
  const { api } = setup();
  let resolveFirst!: (value: ContractView) => void;
  const get = vi.fn().mockImplementation((lookupId: string) =>
    lookupId === id
      ? new Promise<ContractView>((resolve) => {
          resolveFirst = resolve;
        })
      : Promise.resolve({ ...draft, id: tenant }),
  );
  api.get = get;
  const { result, rerender } = renderHook(
    ({ lookupId }) => useContractDetail(api, lookupId, 'Owner'),
    { initialProps: { lookupId: id } },
  );
  rerender({ lookupId: tenant });
  await waitFor(() => expect(result.current.data?.contract.id).toBe(tenant));
  resolveFirst(draft);
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.data?.contract.id).toBe(tenant);
  expect((get.mock.calls[0]![1] as AbortSignal).aborted).toBe(true);
});
it('keeps onboarding drafts out of lifecycle reads and actions even for Owner deep links', async () => {
  const c = {
    ...draft,
    status: 'Draft',
    onboardingDraft: true,
    tenantUserId: null,
    signatures: [],
  };
  const { api, request } = setup(c);
  const { result } = renderHook(() => useContractDetail(api, id, 'Owner'));
  await waitFor(() => expect(result.current.data?.contract.id).toBe(id));
  expect(request.mock.calls.map(([path]) => path)).toEqual([`/api/v1/contracts/${id}`]);
  expect(contractActions(c, null, 'Owner', owner)).toEqual([]);
});

it('keeps the contract accessible when settlement history alone is unavailable and clears access on 403', async () => {
  const moveOut = {
    id,
    status: 'Completed',
    proposedDate: '2026-11-16',
    reason: 'Synthetic',
  } as MoveOut;
  const { api } = setup({ ...draft, status: 'Terminated' }, false, moveOut);
  const history = vi.spyOn(api, 'history').mockRejectedValue({ status: 503 });
  const hook = renderHook(() => useContractDetail(api, id, 'Owner'));
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  expect(hook.result.current.data?.contract.status).toBe('Terminated');
  expect(hook.result.current.data?.history).toEqual([]);
  expect(hook.result.current.data?.historyError).toBeTruthy();
  history.mockRejectedValue({ status: 403 });
  act(() => hook.result.current.reload());
  await waitFor(() => expect(hook.result.current.data).toBeNull());
  expect(hook.result.current.error).toBeTruthy();
});

it('refreshes a conflicted physical-closure review and requires reopening before another submission', async () => {
  const c = { ...draft, status: 'Active' };
  const { api } = setup(c);
  const mutate = vi.spyOn(api, 'mutate').mockRejectedValue({ status: 409 });
  const onConflict = vi.fn();
  const action = contractActions(
    c,
    { status: 'Inspected', ownerConfirmedInspection: true } as MoveOut,
    'Owner',
    owner,
  ).find((a) => a.operation === 'move-out/complete')!;
  const onSuccess = vi.fn();
  mount(
    <ContractActionDialog
      api={api}
      contract={c}
      action={action}
      keys={mutationKeys(() => owner)}
      actorId={owner}
      onClose={vi.fn()}
      onSuccess={onSuccess}
      onConflict={onConflict}
    />,
  );
  fireEvent.change(screen.getByLabelText('Ngày kết thúc thực tế'), {
    target: { value: '2026-11-16' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận' }));
  await waitFor(() => expect(onConflict).toHaveBeenCalledTimes(1));
  expect(screen.getByRole('button', { name: 'Xác nhận' })).toBeDisabled();
  expect(onSuccess).not.toHaveBeenCalled();
  expect(mutate).toHaveBeenCalledTimes(1);
});
