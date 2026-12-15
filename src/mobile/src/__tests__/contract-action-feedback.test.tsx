// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError } from '../../../../packages/client-core/src/api';
import {
  businessToday,
  contractActions,
  contractClient,
  mutationKeys,
  type ContractAction,
  type ContractClient,
  type ContractView,
  type TerminationReview,
} from '../../../../packages/client-core/src/contracts';
import { ownerMoveOutAction } from '../features/contracts/contractSections';
vi.mock('../features/contracts/signing/SigningSetup', () => ({
  SignatureImageSection: () => null,
  SignaturePlacementField: () => null,
}));
vi.mock('../features/contracts/ContractNotice', () => ({
  ContractNotice: ({ message }: { message: string }) => <span>{message}</span>,
}));
vi.mock('../lib/useFeedbackState', () => ({ useFeedbackState: () => React.useState('') }));
vi.mock('../components/IdentityDateField', () => ({
  IdentityDateField: ({
    label,
    value,
    onChange,
    error,
  }: {
    label: string;
    value: string;
    onChange: (value: string) => void;
    error: boolean;
  }) => (
    <input
      aria-label={label}
      aria-invalid={error}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));
type FieldProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  focusOnError?: boolean;
  options?: { id: string; label: string }[];
};
vi.mock('../components/WorkflowControls', () => ({
  Input: ({ label, value, onChange, error, focusOnError }: FieldProps) => (
    <label>
      {label}
      <input
        aria-label={label}
        data-focus-invalid={focusOnError}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      {error && <span role="alert">{error}</span>}
    </label>
  ),
  ChoiceField: ({ label, value, onChange, error, options }: FieldProps) => (
    <label>
      {label}
      <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">Chọn</option>
        {options?.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
      {error && <span role="alert">{error}</span>}
    </label>
  ),
}));
type ButtonProps = { children: React.ReactNode; disabled?: boolean; onPress: () => void };
vi.mock('../components/WorkspaceKit', () => ({
  Box: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Heading: ({ title }: { title: string }) => <h2>{title}</h2>,
  Action: ({ children, disabled, onPress }: ButtonProps) => (
    <button disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('react-native-paper', () => ({
  Text: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  HelperText: ({ children }: { children: React.ReactNode }) => <span role="alert">{children}</span>,
  Button: ({ children, disabled, onPress }: ButtonProps) => (
    <button disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
  Checkbox: {
    Item: ({ label, status, onPress }: { label: string; status: string; onPress: () => void }) => (
      <label>
        <input type="checkbox" checked={status === 'checked'} onChange={onPress} />
        {label}
      </label>
    ),
  },
}));
import { ContractActionForm } from '../features/contracts/ContractActionForm';
afterEach(cleanup);
const contract = {
  id: 'c0000000-0000-4000-8000-000000000001',
  startDate: '2099-01-01',
  endDate: '2100-01-01',
} as ContractView;
function form(action: ContractAction, errors: Record<string, string[]>) {
  const mutate = vi.fn().mockRejectedValue(new ApiError(400, { code: 'validation_error', errors }));
  render(
    <ContractActionForm
      api={{ mutate, transport: vi.fn() } as unknown as ContractClient}
      action={action}
      contract={contract}
      keys={mutationKeys(() => 'test-key')}
      onSuccess={vi.fn()}
    />,
  );
  return mutate;
}
function confirm() {
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận' }));
}
it('maps backend selector/text errors, preserves the draft and clears only the edited error', async () => {
  const mutate = form(
    {
      operation: 'holding-cancellation',
      label: 'Hủy giữ chỗ',
      fields: [{ name: 'reason', label: 'Lý do', type: 'multiline' }],
    } as ContractAction,
    { Cause: ['Vui lòng chọn lại nguyên nhân.'], Reason: ['Kiểm tra lý do.'] },
  );
  fireEvent.change(screen.getByLabelText('Nguyên nhân hủy giữ chỗ'), { target: { value: '0' } });
  fireEvent.change(screen.getByLabelText('Lý do'), { target: { value: 'Lý do bản nháp' } });
  confirm();
  await waitFor(() => expect(mutate).toHaveBeenCalledOnce());
  expect(await screen.findByText('Vui lòng chọn lại nguyên nhân.')).toBeTruthy();
  expect(screen.getByLabelText('Lý do')).toHaveProperty('value', 'Lý do bản nháp');
  expect(screen.getByLabelText('Lý do').getAttribute('data-focus-invalid')).toBe('true');
  fireEvent.change(screen.getByLabelText('Nguyên nhân hủy giữ chỗ'), { target: { value: '1' } });
  expect(screen.queryByText('Vui lòng chọn lại nguyên nhân.')).toBeNull();
  expect(screen.getByText('Kiểm tra lý do.')).toBeTruthy();
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
});

it('shows a server date error beside the date field and keeps the selected date', async () => {
  const mutate = form(
    {
      operation: 'termination-requests',
      label: 'Trả phòng trước hạn',
      fields: [{ name: 'proposedDate', label: 'Ngày trả phòng', type: 'date' }],
    } as ContractAction,
    { ProposedDate: ['Ngày đã thay đổi. Hãy kiểm tra lại.'] },
  );
  fireEvent.change(screen.getByLabelText('Ngày trả phòng'), { target: { value: '05-11-2099' } });
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Gửi yêu cầu' }));
  await waitFor(() => expect(mutate).toHaveBeenCalledOnce());
  expect(await screen.findByRole('alert')).toHaveProperty(
    'textContent',
    'Ngày đã thay đổi. Hãy kiểm tra lại.',
  );
  expect(screen.getByLabelText('Ngày trả phòng')).toHaveProperty('value', '05-11-2099');
  fireEvent.change(screen.getByLabelText('Ngày trả phòng'), { target: { value: '06-11-2099' } });
  expect(screen.queryByRole('alert')).toBeNull();
});

it.each(['Owner', 'Staff'] as const)(
  'sends a forced %s move-out request with current business date and reason',
  async (role) => {
    const c = {
      ...contract,
      endDate: '2099-12-31',
      kind: 'Main',
      status: 'Active',
      signatures: [],
    } as ContractView;
    const action =
      role === 'Owner'
        ? ownerMoveOutAction(c, null, role)!
        : contractActions(c, null, role, c.ownerSignerId).find(
            (a) => a.operation === 'forced-move-out',
          )!;
    const transport = vi.fn().mockResolvedValue({ id: c.id, status: 'Requested', isForced: true });
    const onSuccess = vi.fn();
    render(
      <ContractActionForm
        api={contractClient(transport)}
        action={action}
        contract={c}
        keys={mutationKeys(() => 'move-out-key')}
        onSuccess={onSuccess}
      />,
    );
    expect(screen.queryByLabelText(/Ngày bàn giao trả phòng|Ngày dự kiến trả phòng/)).toBeNull();
    const submit = screen.getByRole('button', { name: 'Gửi yêu cầu trả phòng' });
    fireEvent.click(submit);
    expect(transport).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Lý do'), { target: { value: '  Bỏ phòng  ' } });
    if (role === 'Staff') fireEvent.click(screen.getByRole('checkbox'));
    else expect(screen.queryByRole('checkbox')).toBeNull();
    fireEvent.click(submit);
    fireEvent.click(submit);
    await waitFor(() => expect(onSuccess).toHaveBeenCalledOnce());
    expect(transport).toHaveBeenCalledOnce();
    expect(transport).toHaveBeenCalledWith('/api/v1/contracts/' + c.id + '/' + action.operation, {
      method: 'POST',
      headers: { 'Idempotency-Key': 'move-out-key' },
      body: JSON.stringify({ reason: 'Bỏ phòng', proposedDate: businessToday() }),
    });
  },
);

it.each(['approve', 'reject'] as const)(
  'sends the server review version on Owner termination %s',
  async (decision) => {
    const transport = vi.fn().mockResolvedValue({
      id: contract.id,
      status: decision === 'approve' ? 'Approved' : 'Rejected',
    });
    const onSuccess = vi.fn();
    const action: ContractAction = {
      operation: 'move-out/' + decision,
      label: 'Xét duyệt',
      warning: '',
      fields: decision === 'reject' ? [{ name: 'reason', label: 'Lý do', max: 2000 }] : [],
    };
    render(
      <ContractActionForm
        api={contractClient(transport)}
        action={action}
        contract={contract}
        keys={mutationKeys(() => 'decision-key')}
        expectedVersion={7}
        onSuccess={onSuccess}
      />,
    );
    if (decision === 'reject')
      fireEvent.change(screen.getByLabelText('Lý do'), {
        target: { value: 'Cần bổ sung thông tin' },
      });
    confirm();
    await waitFor(() => expect(onSuccess).toHaveBeenCalledOnce());
    expect(transport).toHaveBeenCalledExactlyOnceWith(
      '/api/v1/contracts/' +
        contract.id +
        '/move-out/' +
        (decision === 'approve' ? 'approve?expectedVersion=7' : 'reject'),
      {
        method: 'POST',
        headers: { 'Idempotency-Key': 'decision-key' },
        body: JSON.stringify(
          decision === 'approve' ? {} : { reason: 'Cần bổ sung thông tin', expectedVersion: 7 },
        ),
      },
    );
  },
);

it.each(['0', '600000'])(
  'approves the final Tenant request with a deposit return of %s',
  async (amount) => {
    const transport = vi.fn().mockResolvedValue({ id: contract.id, status: 'Approved' });
    const review: TerminationReview = {
      status: 'Requested',
      version: 7,
      isForced: false,
      canChooseDepositReturn: true,
      availableDeposit: '1000000',
      locationName: 'Synthetic',
      roomNumber: 'A1',
      tenantName: 'Synthetic Tenant',
      startDate: '2026-01-01',
      endDate: '2027-01-01',
      proposedDate: '2026-12-01',
      reason: 'Synthetic',
      decidedAt: null,
      decidedBy: null,
      rejectionReason: null,
    };
    render(
      <ContractActionForm
        api={contractClient(transport)}
        action={{ operation: 'move-out/approve', label: 'Duyệt', fields: [], warning: '' }}
        contract={contract}
        keys={mutationKeys(() => 'deposit-decision-key')}
        expectedVersion={7}
        terminationReview={review}
        onSuccess={vi.fn()}
      />,
    );
    const input = screen.getByLabelText('Số tiền cọc muốn trả lại (₫)');
    expect((input as HTMLInputElement).value).toBe('0');
    fireEvent.change(input, { target: { value: '1000001' } });
    confirm();
    expect(transport).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: amount } });
    expect(screen.getByRole('button', { name: 'Xác nhận' })).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận' }));
    await waitFor(() => expect(transport).toHaveBeenCalledOnce());
    expect(JSON.parse(transport.mock.calls[0]![1].body)).toEqual({
      earlyTerminationDepositReturn: amount,
    });
  },
);

it('blocks an unversioned termination decision and requires reloading after a conflict', async () => {
  const transport = vi
    .fn()
    .mockRejectedValue(new ApiError(409, { code: 'move_out_not_pending_approval' }));
  const onConflict = vi.fn();
  const action: ContractAction = {
    operation: 'move-out/approve',
    label: 'Duyệt',
    fields: [],
    warning: '',
  };
  const props = {
    api: contractClient(transport),
    action,
    contract,
    keys: mutationKeys(() => 'key'),
    onSuccess: vi.fn(),
    onConflict,
  };
  const view = render(<ContractActionForm {...props} />);
  confirm();
  expect(transport).not.toHaveBeenCalled();
  view.rerender(<ContractActionForm {...props} expectedVersion={2} />);
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận' }));
  await waitFor(() => expect(onConflict).toHaveBeenCalledOnce());
  expect(screen.getByRole('button', { name: 'Xác nhận' })).toHaveProperty('disabled', true);
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận' }));
  expect(transport).toHaveBeenCalledOnce();
});
