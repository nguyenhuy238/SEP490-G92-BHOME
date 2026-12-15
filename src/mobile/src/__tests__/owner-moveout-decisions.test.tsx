// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  contractClient,
  type FinalInspection,
  type MoveOut,
  type SettlementSummary,
} from '../../../../packages/client-core/src/contracts';
const state = vi.hoisted(() => ({ role: 'Owner', request: vi.fn(), changed: vi.fn() }));
vi.mock('../lib/SessionProvider', () => ({
  useSession: () => ({ session: { roles: [state.role] } }),
}));
vi.mock('react-native-paper', () => ({
  Text: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Checkbox: {
    Item: ({ label, status, onPress }: { label: string; status: string; onPress: () => void }) => (
      <input aria-label={label} type="checkbox" checked={status === 'checked'} onChange={onPress} />
    ),
  },
}));
vi.mock('../components/WorkspaceKit', () => ({
  ui: {},
  Box: ({ children }: { children: React.ReactNode }) => <section>{children}</section>,
  Heading: ({ title }: { title: string }) => <h2>{title}</h2>,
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
vi.mock('../theme/theme', () => ({ colors: { amber: '#92400e', amberSoft: '#fef3c7' } }));
vi.mock('../components/WorkflowControls', () => ({
  ChoiceField: ({
    label,
    value,
    options,
    onChange,
  }: {
    label: string;
    value: string;
    options: { id: string; label: string }[];
    onChange: (v: string) => void;
  }) => (
    <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">Chọn</option>
      {options.map((option) => (
        <option key={option.id} value={option.id}>
          {option.label}
        </option>
      ))}
    </select>
  ),
  Input: ({
    label,
    value,
    onChange,
  }: {
    label: string;
    value: string;
    onChange: (v: string) => void;
  }) => <input aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />,
}));
vi.mock('../features/contracts/ContractEvidence', () => ({
  ContractEvidence: ({
    contractId,
    evidenceId,
    handover,
    draftHandoverEvidence,
  }: {
    contractId: string;
    evidenceId: string;
    handover?: boolean;
    draftHandoverEvidence?: boolean;
  }) => (
    <div data-source={draftHandoverEvidence ? 'draft' : handover ? 'handover' : 'final'}>
      {contractId}:{evidenceId}
    </div>
  ),
}));
import { OwnerMoveOutDecisions } from '../features/owner/OwnerMoveOutDecisions';
const api = contractClient(state.request);
const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const inspectionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const baselineId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const label = 'Tường, trần và sàn';
const confirmation = 'Tôi đã đối chiếu biên bản, bằng chứng và toàn bộ khoản phí';
const sendLabel = 'Gửi đề xuất quyết toán';
const source = {
  kind: 'RoomCheck',
  roomCheckCode: 'walls_ceiling_floor',
  label,
  baseline: 'Tốt',
  observed: 'Có vấn đề',
  chargeable: true,
  evidenceIds: ['return-photo'],
  baselineEvidenceIds: ['opening-photo'],
};
const quote = {
  contractId: id,
  reference: 'ref1',
  inspectionId,
  inspectionVersion: 3,
  baselineContractId: baselineId,
  verifiedDeposit: '400000',
  availableDeposit: '400000',
  existingOutstanding: '100000',
  automaticCharges: [
    {
      kind: 'FinalUtility',
      code: 'Electricity',
      name: 'Điện cuối kỳ',
      amount: '20000',
      reference: 'utility-ref',
      missingInputs: [],
    },
  ],
  status: 'None',
  latestProposal: null,
  items: [
    source,
    {
      kind: 'Access',
      accessType: 'RoomKey',
      label: 'Chìa khóa',
      baseline: '2',
      observed: '2',
      chargeable: false,
      evidenceIds: [],
    },
  ],
};
function mount(
  view: object = quote,
  options: {
    forced?: boolean;
    status?: string;
    fetchError?: object;
    draft?: object;
    draftError?: object;
    summary?: SettlementSummary;
    initialPaymentRequired?: boolean;
    ownerDecision?: string;
  } = {},
) {
  state.request.mockImplementation(async (path: string, init?: RequestInit) => {
    if (init?.method === 'POST')
      return path.endsWith('/move-out/complete') ? { id, status: 'Terminated' } : {};
    if (path.endsWith('/handover/draft')) {
      if (options.draftError) throw options.draftError;
      return options.draft ?? null;
    }
    if (options.fetchError) throw options.fetchError;
    return view;
  });
  return render(
    <OwnerMoveOutDecisions
      api={api}
      id={id}
      moveOut={
        { status: options.status ?? 'Inspected', version: 5, isForced: options.forced } as MoveOut
      }
      inspection={
        {
          id: inspectionId,
          version: 3,
          baselineContractId: baselineId,
          ownerDecision: options.ownerDecision ?? null,
          observed: { date: '2026-11-22' },
        } as FinalInspection
      }
      summary={options.summary}
      initialPaymentRequired={options.initialPaymentRequired}
      onChanged={state.changed}
    />,
  );
}
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  state.role = 'Owner';
});
function postCalls() {
  return state.request.mock.calls.filter(([, init]) => init?.method === 'POST');
}
const disabled = () =>
  (screen.getByRole('button', { name: sendLabel }) as HTMLButtonElement).disabled;

it('warns Owner of early termination, validates the return and requires fresh consent after edits', async () => {
  mount({
    ...quote,
    tenantEarlyTermination: true,
    approvedEarlyTerminationDepositReturn: '200000',
    existingOutstanding: '0',
    automaticCharges: [
      ...quote.automaticCharges,
      {
        kind: 'EarlyTerminationDeposit',
        code: 'EarlyTerminationDeposit',
        name: 'Giữ cọc trước hạn',
        amount: '400000',
        reference: 'deposit',
        missingInputs: [],
      },
    ],
  });
  const input = await screen.findByLabelText('Số tiền cọc muốn trả lại (₫)');
  expect((input as HTMLInputElement).value).toBe('200000');
  expect(screen.getByText('Hợp đồng chấm dứt trước hạn')).toBeTruthy();
  fireEvent.change(input, { target: { value: '400001' } });
  fireEvent.click(screen.getByLabelText(confirmation));
  expect(disabled()).toBe(true);
  fireEvent.change(input, { target: { value: '200000' } });
  expect(disabled()).toBe(true);
  expect(screen.getByText(/Chênh lệch dự kiến:.*180\.000/)).toBeTruthy();
  fireEvent.click(screen.getByLabelText(confirmation));
  fireEvent.click(screen.getByText(sendLabel));
  await waitFor(() => expect(postCalls()).toHaveLength(1));
  expect(JSON.parse(postCalls()[0]![1].body)).toMatchObject({
    earlyTerminationDepositReturn: '200000',
    expectedReference: 'ref1',
  });
});
async function price() {
  await screen.findByLabelText('Phí · ' + label);
  fireEvent.change(screen.getByLabelText('Phí · ' + label), { target: { value: '20000' } });
  fireEvent.change(screen.getByLabelText('Lý do · ' + label), {
    target: { value: 'Hư hỏng tường' },
  });
  fireEvent.click(screen.getByLabelText(confirmation));
}
it('sends the canonical proposal with matching version and server-selected source, not legacy physical approval', async () => {
  mount();
  await screen.findByLabelText('Phí · ' + label);
  expect(disabled()).toBe(true);
  expect(screen.queryByLabelText('Phí · Chìa khóa')).toBeNull();
  expect(screen.getByText(baselineId + ':opening-photo').getAttribute('data-source')).toBe(
    'handover',
  );
  expect(screen.getByText(id + ':return-photo').getAttribute('data-source')).toBe('final');
  expect(screen.queryByText('Xác nhận biên bản kiểm tra')).toBeNull();
  await price();
  let finish!: (value: unknown) => void;
  state.request.mockImplementation((_path, init) =>
    init?.method === 'POST'
      ? new Promise((resolve) => {
          finish = resolve;
        })
      : Promise.resolve(quote),
  );
  fireEvent.click(screen.getByText(sendLabel));
  fireEvent.click(screen.getByText(sendLabel));
  expect(postCalls()).toHaveLength(1);
  const [path, init] = postCalls()[0]!;
  expect(path).toBe('/api/v1/contracts/' + id + '/move-out/receivables/proposal');
  expect(JSON.parse(init.body)).toEqual({
    expectedReference: 'ref1',
    inspectionId,
    inspectionVersion: 3,
    items: [
      {
        kind: 'RoomCheck',
        roomCheckCode: 'walls_ceiling_floor',
        amount: '20000',
        reason: 'Hư hỏng tường',
      },
    ],
    note: null,
  });
  expect(init.headers['Idempotency-Key']).toBeTruthy();
  expect(state.changed).not.toHaveBeenCalled();
  finish({});
  await waitFor(() => expect(state.changed).toHaveBeenCalledOnce());
  expect(screen.queryByText(sendLabel)).toBeNull();
});
it('rejects invalid amounts and requires reasons before sending', async () => {
  mount();
  const amount = await screen.findByLabelText('Phí · ' + label);
  fireEvent.change(amount, { target: { value: '20000' } });
  fireEvent.click(screen.getByLabelText(confirmation));
  expect(disabled()).toBe(true);
  fireEvent.change(screen.getByLabelText('Lý do · ' + label), { target: { value: 'Hư hỏng' } });
  for (const value of ['-1', '0.5', '1000000000000000000']) {
    fireEvent.change(amount, { target: { value } });
    fireEvent.click(screen.getByLabelText(confirmation));
    expect(disabled()).toBe(true);
  }
  expect(postCalls()).toHaveLength(0);
});
it('keeps gross final rent visible and includes its backend prepaid credit in the displayed estimate', async () => {
  mount({
    ...quote,
    automaticCharges: [
      ...quote.automaticCharges,
      {
        kind: 'FinalFixed',
        code: 'RENT',
        name: 'Tiền thuê cuối kỳ',
        amount: '300000',
        prepaidRentApplied: '300000',
        reference: 'rent-ref',
        missingInputs: [],
      },
    ],
  });
  await screen.findByText(/Tiền thuê cuối kỳ: 300.000/);
  expect(screen.getByText(/Tiền thuê đã trả trước: −300.000/)).toBeTruthy();
  expect(screen.getByText(/Chênh lệch dự kiến: 280.000/)).toBeTruthy();
});
it.each([
  { automaticCharges: null },
  { availableDeposit: null },
  { existingOutstanding: null },
  { automaticCharges: [{ ...quote.automaticCharges[0], amount: null, missingInputs: ['meter'] }] },
])('blocks missing automatic charges or unverified balances (%j)', async (patch) => {
  mount({ ...quote, ...patch });
  await price();
  expect(disabled()).toBe(true);
  expect(postCalls()).toHaveLength(0);
});
it.each([{ inspectionVersion: 4 }, { inspectionId: 'different' }, { contractId: 'different' }])(
  'does not accept a mismatched preview (%j)',
  async (patch) => {
    mount({ ...quote, ...patch });
    await screen.findByText(/Dữ liệu kiểm kê đã thay đổi/);
    expect(screen.queryByText(sendLabel)).toBeNull();
  },
);

const accepted = {
  ...quote,
  status: 'Accepted',
  latestProposal: { id: 'proposal-1', items: [], tenantFeedback: { confirmed: true, reason: '' } },
};
const completeSummary = {
  contractId: id,
  reference: 'ledger-1',
  resolved: true,
  otherActiveContracts: false,
} as SettlementSummary;
it.each([
  [false, false, false],
  [false, true, true],
  [true, true, false],
])(
  'gates confirmed inspection without proposal: canonical=%s resolved=%s',
  async (initialPaymentRequired, resolved, allowed) => {
    mount(quote, {
      ownerDecision: 'Confirmed',
      initialPaymentRequired,
      summary: { ...completeSummary, resolved },
    });
    await screen.findByText('Tải lại dữ liệu phí');
    expect(!!screen.queryByRole('button', { name: 'Hoàn tất trả phòng' })).toBe(allowed);
    expect(postCalls()).toHaveLength(0);
  },
);
it('completes an accepted current proposal only with a resolved ledger and explicit room disposition', async () => {
  mount(accepted, { summary: completeSummary });
  const button = (await screen.findByRole('button', {
    name: 'Hoàn tất trả phòng',
  })) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Trạng thái phòng sau trả phòng'), {
    target: { value: 'Unavailable' },
  });
  fireEvent.click(screen.getByLabelText('Tôi xác nhận hoàn tất trả phòng và kết thúc hợp đồng'));
  expect(button.disabled).toBe(false);
  fireEvent.click(button);
  await waitFor(() => expect(state.changed).toHaveBeenCalledOnce());
  expect(postCalls()).toHaveLength(1);
  expect(JSON.parse(postCalls()[0]![1].body)).toEqual({
    actualEndDate: '2026-11-22',
    roomDisposition: 'Unavailable',
  });
});
it.each([
  [accepted, { ...completeSummary, resolved: false }],
  [{ ...accepted, status: 'Outdated' }, completeSummary],
  [{ ...accepted, status: 'PendingTenant' }, completeSummary],
])(
  'does not expose completion for an unresolved or non-current accepted proposal',
  async (view, summary) => {
    mount(view, { summary });
    await screen.findByText('Tải lại dữ liệu phí');
    expect(screen.queryByRole('button', { name: 'Hoàn tất trả phòng' })).toBeNull();
    expect(postCalls()).toHaveLength(0);
  },
);
it.each(['PendingTenant', 'Accepted', 'Issued'])('does not resend status %s', async (status) => {
  mount({ ...quote, status });
  await screen.findByText('Tường, trần và sàn');
  expect(screen.queryByText(sendLabel)).toBeNull();
  expect(postCalls()).toHaveLength(0);
});
it('shows disputed charge and can send revised proposal', async () => {
  mount({
    ...quote,
    status: 'Disputed',
    latestProposal: {
      id: 'proposal1',
      note: null,
      items: [{ ...source, amount: '10000', reason: 'Cũ' }],
      tenantFeedback: {
        confirmed: false,
        reason: 'Cần xem xét',
        disputedItems: [{ ...source, reason: 'Không đồng ý' }],
      },
    },
  });
  expect(await screen.findByText('Yêu cầu xem xét: Không đồng ý')).toBeTruthy();
  await price();
  fireEvent.click(screen.getByText(sendLabel));
  await waitFor(() => expect(postCalls()).toHaveLength(1));
});
it('requires a refreshed server snapshot on conflict and retains the key for an unchanged retry', async () => {
  mount();
  await price();
  state.request.mockImplementation(async (_path, init) => {
    if (init?.method === 'POST') throw { status: 409 };
    return quote;
  });
  fireEvent.click(screen.getByText(sendLabel));
  await screen.findByText(/Tải lại dữ liệu trước khi gửi lại/);
  expect(screen.queryByText(sendLabel)).toBeNull();
  expect(state.changed).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Tải lại dữ liệu phí'));
  await price();
  fireEvent.click(screen.getByText(sendLabel));
  await waitFor(() => expect(postCalls()).toHaveLength(2));
  expect(postCalls()[1]![1].headers['Idempotency-Key']).toBe(
    postCalls()[0]![1].headers['Idempotency-Key'],
  );
});
it('exposes no proposal GET or POST to Staff or Tenant', () => {
  state.role = 'Staff';
  const first = mount();
  expect(state.request).not.toHaveBeenCalled();
  first.unmount();
  state.role = 'Tenant';
  const second = mount();
  expect(state.request).not.toHaveBeenCalled();
  second.unmount();
});
it('allows Owner to confirm forced settlement without creating a Tenant proposal', async () => {
  mount({ ...quote, forced: true }, { forced: true });
  await price();
  expect(screen.queryByText(sendLabel)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Hoàn tất trả phòng' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận quyết toán bắt buộc' }));
  await waitFor(() => expect(postCalls()).toHaveLength(1));
  expect(postCalls()[0]![0]).toBe('/api/v1/contracts/' + id + '/move-out/receivables/forced-close');
  expect(JSON.parse(postCalls()[0]![1].body)).toMatchObject({
    expectedReference: 'ref1',
    inspectionId,
    inspectionVersion: 3,
  });
});
it('allows forced completion only after server-confirmed settlement even with unpaid balance', async () => {
  mount(
    {
      ...quote,
      forced: true,
      forcedSettlement: {
        contractId: id,
        reference: 'forced-close-ref',
        outstandingAmount: '100000',
        remainingDeposit: '200000',
        forcedInspectionId: inspectionId,
        forcedInspectionVersion: 3,
      },
    },
    { forced: true, summary: { ...completeSummary, resolved: false } },
  );
  const button = await screen.findByRole('button', { name: 'Hoàn tất trả phòng' });
  expect(screen.queryByText(sendLabel)).toBeNull();
  expect(screen.queryByText('Xác nhận quyết toán bắt buộc')).toBeNull();
  fireEvent.change(screen.getByLabelText('Trạng thái phòng sau trả phòng'), {
    target: { value: 'Available' },
  });
  fireEvent.click(screen.getByLabelText('Tôi xác nhận hoàn tất trả phòng và kết thúc hợp đồng'));
  fireEvent.click(button);
  await waitFor(() => expect(state.changed).toHaveBeenCalledOnce());
  expect(postCalls()[0]![0]).toBe('/api/v1/contracts/' + id + '/move-out/complete');
});
it('rejects a forced settlement from a different inspection version', async () => {
  mount(
    {
      ...quote,
      forced: true,
      forcedSettlement: {
        contractId: id,
        reference: 'forced-close-ref',
        outstandingAmount: '100000',
        remainingDeposit: '200000',
        forcedInspectionId: inspectionId,
        forcedInspectionVersion: 2,
      },
    },
    { forced: true, summary: completeSummary },
  );
  await screen.findByText('Owner đã xác nhận quyết toán');
  expect(screen.queryByRole('button', { name: 'Hoàn tất trả phòng' })).toBeNull();
});
it('hides the proposal form if the preview request fails', async () => {
  mount(quote, { fetchError: { status: 403 } });
  await screen.findByText('Tải lại dữ liệu phí');
  expect(screen.queryByText(sendLabel)).toBeNull();
});
it('prefers the authorized selected contract draft evidence over the baseline fallback', async () => {
  mount(quote, {
    draft: {
      contractId: id,
      roomChecks: [{ code: source.roomCheckCode, evidenceIds: ['draft-photo'] }],
    },
  });
  expect((await screen.findByText(id + ':draft-photo')).getAttribute('data-source')).toBe('draft');
  expect(screen.queryByText(baselineId + ':opening-photo')).toBeNull();
});
it('requires a successful evidence refresh before sending when the draft request is forbidden', async () => {
  mount(quote, { draftError: { status: 403 } });
  await price();
  expect(screen.getByText(/Không tải được ảnh bàn giao/)).toBeTruthy();
  expect(disabled()).toBe(true);
  expect(postCalls()).toHaveLength(0);
});
it('allows an explicitly confirmed zero manual charge when the server provides automatic fees', async () => {
  mount();
  await screen.findByLabelText('Phí · ' + label);
  fireEvent.click(screen.getByLabelText(confirmation));
  fireEvent.click(screen.getByText(sendLabel));
  await waitFor(() => expect(postCalls()).toHaveLength(1));
  expect(JSON.parse(postCalls()[0]![1].body).items).toEqual([]);
});

it('accepts the actual string-version preview and sends the numeric inspection version', async () => {
  mount({ ...quote, inspectionVersion: '3' });
  await price();
  expect(disabled()).toBe(false);
  fireEvent.click(screen.getByText(sendLabel));
  await waitFor(() => expect(postCalls()).toHaveLength(1));
  expect(JSON.parse(postCalls()[0]![1].body).inspectionVersion).toBe(3);
});
it.each(['4', '', '03', '3.0', ' 3', '3e0', null, true])(
  'rejects malformed or stale wire version %j without issuing a mutation',
  async (inspectionVersion) => {
    mount({ ...quote, inspectionVersion });
    await screen.findByText(/Dữ liệu kiểm kê đã thay đổi/);
    expect(screen.queryByText(sendLabel)).toBeNull();
    expect(postCalls()).toHaveLength(0);
  },
);
