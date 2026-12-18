// @vitest-environment jsdom
import React, { useEffect, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ContractView, Readiness } from '../../../../packages/client-core/src/contracts';
import { contractClient } from '../../../../packages/client-core/src/contracts';
import type { MainDraftView } from '../../../../packages/client-core/src/mainDrafts';
const state = vi.hoisted(() => ({
  request: vi.fn(),
  roles: ['Owner'],
  signer: {
    id: 'resident',
    roomId: 'room',
    residentType: 'Representative',
    verificationStatus: 'Verified',
    tenantUserId: null as string | null,
    contactEmail: 'synthetic@example.invalid',
  },
}));
const transport = {
  request: (path: string, ...args: unknown[]) =>
    path.startsWith('/api/v1/residents/')
      ? Promise.resolve(state.signer)
      : state.request(path, ...args),
};
vi.mock('../lib/SessionProvider', () => ({
  useSession: () => ({ api: transport, session: { roles: state.roles } }),
}));
vi.mock('../lib/randomUUID', () => ({ randomUUID: () => '10000000-0000-4000-8000-000000000001' }));
vi.mock('react-native', () => ({
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
  }: {
    children: React.ReactNode;
    onPress: () => void;
    accessibilityLabel?: string;
  }) => (
    <button onClick={onPress} aria-label={accessibilityLabel}>
      {children}
    </button>
  ),
  StyleSheet: { create: (value: unknown) => value },
  View: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Image: ({ accessibilityLabel }: { accessibilityLabel: string }) => (
    <span>{accessibilityLabel}</span>
  ),
}));
vi.mock('react-native-paper', () => ({
  MD3LightTheme: { colors: {} },
  configureFonts: () => ({}),
  Icon: () => null,
  Text: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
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
  Checkbox: {
    Item: ({
      label,
      status,
      disabled,
      onPress,
    }: {
      label: string;
      status: string;
      disabled: boolean;
      onPress: () => void;
    }) => (
      <label>
        <input
          type="checkbox"
          checked={status === 'checked'}
          disabled={disabled}
          onChange={onPress}
        />
        {label}
      </label>
    ),
  },
}));
vi.mock('../components/WorkspaceKit', () => ({
  ui: {},
  Row: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Box: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Heading: ({ title }: { title: string }) => <h2>{title}</h2>,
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
    <button onClick={onPress} disabled={disabled}>
      {children}
    </button>
  ),
}));
vi.mock('../components/WorkflowControls', () => ({
  Input: ({
    label,
    value,
    onChange,
  }: {
    label: string;
    value: string;
    onChange: (v: string) => void;
  }) => <input aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />,
  ChoiceField: ({
    label,
    value,
    options,
    disabled,
    onChange,
  }: {
    label: string;
    value: string;
    options: { id: string; label: string }[];
    disabled: boolean;
    onChange: (value: string) => void;
  }) => (
    <select
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">Chọn</option>
      {options.map((option) => (
        <option key={option.id} value={option.id}>
          {option.label}
        </option>
      ))}
    </select>
  ),
}));
vi.mock('../features/contracts/ContractActionForm', () => ({
  ContractActionForm: ({
    onSuccess,
    action,
  }: {
    onSuccess: () => void;
    action: { operation: string };
  }) => <button onClick={() => onSuccess()}>Submit {action.operation}</button>,
  SigningCertificates: () => null,
}));
vi.mock('../features/contracts/ContractEvidence', () => ({ ContractEvidence: () => null }));
vi.mock('../features/contracts/ContractWorkflowPanel', () => ({
  ContractWorkflowPanel: () => <span>Private documents</span>,
}));
vi.mock('../features/contracts/signing/ContractPdfPreview', () => ({
  ContractPdfPreview: ({
    document,
    onReady,
    previewErrorCode,
    onRegenerate,
    onDocumentError,
  }: {
    document: { id: string } | null;
    onReady?: (id: string) => void;
    previewErrorCode?: string;
    onRegenerate?: () => void;
    onDocumentError?: (error: unknown) => void;
  }) => {
    useEffect(() => {
      if (document) onReady?.(document.id);
    }, [document, onReady]);
    return document ? (
      <>
        <span>Private PDF {document.id}</span>
        <button onClick={() => onDocumentError?.({ code: 'contract_document_integrity_failed' })}>
          Fail private PDF
        </button>
      </>
    ) : (
      <>
        <span>{mainDraftMessages[previewErrorCode ?? '']}</span>
        <button onClick={onRegenerate}>Tạo lại PDF</button>
      </>
    );
  },
}));
import { RentalContractFlow } from '../features/contracts/main/RentalContractFlow';
import { MainDraftSigningReview } from '../features/contracts/main/MainDraftSigningReview';
import {
  mainDraftClient,
  mainDraftMessages,
} from '../../../../packages/client-core/src/mainDrafts';
import { rentalContractState } from '../features/contracts/main/rentalContractState';

function reviewDraft(version = 4): MainDraftView {
  return {
    id: 'draft',
    status: 'Draft',
    version,
    input: { roomId: 'room', representativeResidentId: 'resident', residentIds: ['resident'] },
    preparation: {
      residents: [
        {
          id: 'resident',
          fullName: 'Verified signer',
          maskedCitizenNumber: '********0000',
          representative: true,
        },
      ],
    },
  } as MainDraftView;
}
function contract(): ContractView {
  return {
    id: 'contract',
    locationId: 'location',
    roomId: 'room',
    roomNumber: 'S101',
    locationName: 'Cơ sở tổng hợp',
    kind: 'Main',
    status: 'PendingSigning',
    startDate: '2026-11-09',
    endDate: '2027-11-09',
    monthlyRent: '3000000',
    requiredDeposit: '3000000',
    appliedHoldingDeposit: '0',
    terms: 'Điều khoản thử nghiệm',
    signatures: [],
    ownerSignerId: 'owner',
    tenantUserId: 'tenant',
    residentIds: ['resident'],
    representativeResidentId: 'resident',
    activatedAt: null,
    previousContractId: null,
    holdingContractId: null,
    occupants: [{ id: 'resident', label: 'Đại diện tổng hợp', representative: true }],
  };
}
const ready: Readiness = {
  ready: true,
  blockers: [],
  remainingDeposit: '0',
  verifiedDeposit: '3000000',
};
function flow(c = contract(), role = 'Owner', readiness: Readiness | null = null) {
  const reload = vi.fn(),
    list = vi.fn();
  const api = { transport: state.request } as never;
  render(
    <RentalContractFlow
      api={api}
      contract={c}
      role={role}
      actorId={role === 'Tenant' ? 'tenant' : role === 'Owner' ? 'owner' : 'staff'}
      readiness={readiness}
      onChanged={reload}
      onList={list}
    />,
  );
  return { reload, list };
}
beforeEach(() => {
  state.request.mockReset();
  state.request.mockImplementation(async (path: string) => {
    if (path.endsWith('/initial-payment'))
      throw { status: 409, code: 'initial_payment_not_enabled_for_contract' };
  });
  state.roles = ['Owner'];
  state.signer.tenantUserId = null;
  state.signer.id = 'resident';
});
afterEach(cleanup);
it.each([true, false])(
  'Main navigates from real Step 6 to existing Step 7 after fresh backend verification, invitation=%s',
  async (internal) => {
    const pending = {
      ...contract(),
      signingMode: internal ? 'INTERNAL_OTP_DRAWN' : '',
      tenantUserId: internal ? null : 'tenant',
    };
    const latest = {
      ...pending,
      status: 'PendingActivation',
      signatures: ['owner', ...(internal ? [] : ['tenant'])].map((signerUserId, n) => ({
        id: String(n),
        signerUserId,
        status: 'Signed',
        signedAt: null,
      })),
    };
    const api = contractClient(state.request);
    state.request.mockImplementation(async (path: string) => {
      if (path.endsWith('/internal-signing'))
        return {
          invitations: [],
          tenantAcceptedAt: '2026-11-15T00:00:00Z',
          ownerAcceptedAt: '2026-11-15T00:00:00Z',
          canContinue: true,
        };
      if (path.endsWith('/signing-methods')) return { methods: [], default: null };
      if (path.endsWith('/contract')) return latest;
      throw new Error(path);
    });
    function Wizard() {
      const [c, setContract] = useState(pending);
      return (
        <RentalContractFlow
          api={api}
          contract={c}
          role="Owner"
          actorId="owner"
          readiness={null}
          initialStep={1}
          onChanged={() => setContract(latest)}
          onList={() => {}}
        />
      );
    }
    render(<Wizard />);
    const next = await screen.findByRole('button', { name: 'Tiếp tục thanh toán' });
    await waitFor(() => expect(next).toHaveProperty('disabled', false));
    fireEvent.click(next);
    await screen.findByText('Bước 6/7');
    expect(screen.getByText('Tiền cọc hợp đồng')).toBeTruthy();
  },
);
it('Staff step 5 sends the invitation for the released snapshot and offers no generation or simulation actions', async () => {
  const c = {
    ...contract(),
    signingMode: 'INTERNAL_OTP_DRAWN',
    isDevelopmentDemo: true,
    snapshotHash: 'snapshot',
  };
  state.request.mockImplementation(async (path: string) => {
    if (path.endsWith('/internal-signing'))
      return { invitations: [], canContinue: false, sandboxAvailable: true };
    if (path.endsWith('/signing-invitations'))
      return { id: 'invite', status: 'InvitationAcceptedByProvider', expiresAt: '2099-01-01' };
    if (path.endsWith('/contract')) return c;
    throw new Error(path);
  });
  const reload = vi.fn();
  render(
    <RentalContractFlow
      api={contractClient(state.request)}
      contract={c}
      role="Staff"
      actorId="staff"
      readiness={null}
      onChanged={reload}
      onList={vi.fn()}
    />,
  );
  const send = await screen.findByRole<HTMLButtonElement>('button', {
    name: 'Gửi lời mời ký qua email',
  });
  expect(send.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Email nhận lời mời · Đại diện tổng hợp'), {
    target: { value: 'tenant@example.invalid' },
  });
  await waitFor(() => expect(send.disabled).toBe(false));
  fireEvent.click(send);
  await waitFor(() => expect(reload).toHaveBeenCalledOnce());
  const [path, init] = state.request.mock.calls.find(([path]) =>
    path.endsWith('/signing-invitations'),
  )!;
  expect(path).toContain('/contract/');
  expect(JSON.parse(init.body)).toMatchObject({
    snapshotHash: 'snapshot',
    recipientEmail: 'tenant@example.invalid',
  });
  expect(screen.queryByText('Tạo bản PDF để kiểm tra')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Mô phỏng Owner ký' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Tiếp tục thanh toán' })).toBeNull();
});
it('blocks QR after Owner-only confirmation until Staff simulation is persisted and the contract is reloaded', async () => {
  const c = {
    ...contract(),
    status: 'PendingActivation',
    isDevelopmentDemo: true,
    signingMode: 'INTERNAL_OTP_DRAWN',
    ownerOnlySandboxConfirmed: true,
    sandboxTenantSimulated: false,
  };
  let finish!: (value: unknown) => void;
  state.request.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const { reload } = flow(c, 'Staff');
  expect(screen.getByText('Bước 5/7')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Tiếp tục' })).toHaveProperty('disabled', true);
  const simulate = screen.getByRole('button', { name: 'Mô phỏng Tenant ký' });
  fireEvent.click(simulate);
  expect(state.request).toHaveBeenCalledWith(
    '/api/v1/contracts/contract/internal-signing/tenant-simulation',
    expect.objectContaining({ method: 'POST' }),
  );
  expect(reload).not.toHaveBeenCalled();
  await act(async () => finish({ canContinue: true, tenantSimulated: true }));
  expect(reload).toHaveBeenCalledOnce();
  expect(screen.getByRole('button', { name: 'Tiếp tục' })).toHaveProperty('disabled', true);
  expect(screen.queryByText('Thanh toán ban đầu')).toBeNull();
});
it('labels completed Development signing as simulated while allowing inspection of the remaining conditions', () => {
  const c = contract();
  c.isDevelopmentDemo = true;
  c.signatures = ['owner', 'tenant'].map((id) => ({
    id,
    signerUserId: id,
    status: 'Simulated',
    signedAt: null,
  }));
  flow(c);
  expect(screen.getAllByText('Đã mô phỏng')).toHaveLength(2);
  expect(screen.queryByText('Đã ký')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }));
  expect(screen.getByText('Chưa có QR tiền cọc')).toBeTruthy();
  expect(rentalContractState(c, null).completed).not.toContain('sign');
});
it('keeps one-sided and simulated signatures at signing, without marking payment complete', () => {
  const c = contract();
  c.signatures = [
    { id: 's', signerUserId: 'owner', status: 'Signed', signedAt: null },
    { id: 't', signerUserId: 'tenant', status: 'Simulated', signedAt: null },
  ];
  expect(rentalContractState(c, null)).toMatchObject({
    current: 1,
    signed: false,
    completed: ['preview'],
  });
  flow(c);
  expect(screen.getByText('Bước 5/7')).toBeTruthy();
  expect(
    (screen.getByRole('button', { name: 'Tiếp tục thanh toán' }) as HTMLButtonElement).disabled,
  ).toBe(true);
});
it('shows a missing QR honestly and never invents transfer references or marks a payment paid', () => {
  const c = contract();
  c.status = 'PendingActivation';
  c.signatures = ['owner', 'tenant'].map((id) => ({
    id,
    signerUserId: id,
    status: 'Signed',
    signedAt: null,
  }));
  flow(c, 'Tenant', {
    ...ready,
    ready: false,
    remainingDeposit: '3000000',
    verifiedDeposit: '0',
    blockers: ['security_deposit_insufficient'],
  });
  expect(screen.getByText('Bước 6/7')).toBeTruthy();
  expect(screen.getByText('Chưa có QR tiền cọc')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Tôi đã thanh toán' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Kiểm tra kích hoạt' }));
  expect(screen.getByText('Chưa đối chiếu đủ cọc')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Kích hoạt hợp đồng' })).toBeNull();
  expect(state.request).not.toHaveBeenCalled();
});
it('keeps activation blocked for Owner when backend readiness is false', () => {
  const c = contract();
  c.signatures = ['owner', 'tenant'].map((id) => ({
    id,
    signerUserId: id,
    status: 'Signed',
    signedAt: null,
  }));
  flow(c, 'Owner', { ...ready, ready: false, blockers: ['effective_date_not_reached'] });
  expect(screen.queryByRole('button', { name: 'Kích hoạt hợp đồng' })).toBeNull();
  expect(screen.queryByText('Hợp đồng đã được kích hoạt')).toBeNull();
});
it('renders success only from Active and returns to the existing list', () => {
  const c = contract();
  c.status = 'Active';
  const { list } = flow(c);
  expect(screen.getByText('Hợp đồng đã được kích hoạt')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Quay về danh sách hợp đồng' }));
  expect(list).toHaveBeenCalledOnce();
});
it.each([false, true])(
  'shows and settles the shared room QR on Active MAIN (initial payment required=%s) without reactivation',
  async (initialPaymentRequired) => {
    vi.useFakeTimers();
    try {
      let settled = false;
      state.request.mockImplementation(async (path: string) => ({
        contractId: 'contract',
        availability: settled ? 'Settled' : 'Available',
        signingComplete: true,
        charges: [],
        firstMonthRent: '0',
        requiredDeposit: '0',
        holdingCredit: '0',
        verifiedDeposit: '0',
        verifiedRentAndFees: '0',
        outstandingAmount: settled ? '0' : '6000000',
        paid: settled,
        transferReference: 'BH12345678',
        qrImageDataUri: path.endsWith('/transfer-instructions')
          ? 'data:image/png;base64,SYNTHETIC'
          : null,
        advanceRent: {
          requestedPeriods: 3,
          paidPeriods: settled ? 3 : 0,
          registrationAllowed: false,
          maxPeriods: 3,
          mandatoryAmount: '0',
          optionalAmount: '6000000',
          totalAmount: '6000000',
          receivedAmount: settled ? '6000000' : '0',
          unusedAmount: settled ? '6000000' : '0',
          status: settled ? 'FUNDED' : 'REGISTERED',
          periods: [],
        },
      }));
      const c = { ...contract(), status: 'Active', initialPaymentRequired } as ContractView;
      const { reload } = flow(c, 'Tenant', ready);
      await act(async () => {});
      expect(screen.getByText('Hợp đồng đã được kích hoạt')).toBeTruthy();
      expect(screen.getByText('Thanh toán chung của phòng')).toBeTruthy();
      expect(screen.queryByText('Tiền thuê bổ sung tự nguyện')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Xem chi tiết thanh toán' }));
      expect(screen.getByText('Tiền thuê bổ sung tự nguyện')).toBeTruthy();
      expect(screen.getByText('Số tháng đăng ký').parentElement?.textContent).toContain('3 tháng');
      await act(async () =>
        fireEvent.click(screen.getByRole('button', { name: 'Tạo QR thanh toán' })),
      );
      expect(screen.getByText('QR thanh toán chung của phòng')).toBeTruthy();
      settled = true;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30000);
      });
      expect(screen.queryByText('QR thanh toán chung của phòng')).toBeNull();
      expect(
        screen.getByText(
          'Yêu cầu thanh toán chung đã được chốt. Không cần chuyển thêm theo mã này.',
        ),
      ).toBeTruthy();
      expect(screen.queryByText(/Tiếp tục bước kích hoạt/)).toBeNull();
      expect(reload).not.toHaveBeenCalled();
      expect(state.request.mock.calls.some(([path]) => path.endsWith('/activate'))).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  },
);
it('preserves the completed legacy MAIN view when no room checkout exists', async () => {
  const c = { ...contract(), status: 'Active', initialPaymentRequired: false } as ContractView;
  flow(c, 'Tenant', ready);
  await act(async () => {});
  expect(state.request.mock.calls.some(([path]) => path.endsWith('/initial-payment'))).toBe(true);
  expect(screen.getByText('Hợp đồng đã được kích hoạt')).toBeTruthy();
  expect(screen.queryByText('Thanh toán chung của phòng')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Tạo QR thanh toán' })).toBeNull();
});
it('keeps completed MAIN quiet when its original payment is settled without advance rent', async () => {
  state.request.mockResolvedValue({ paid: true, outstandingAmount: '0', advanceRent: null });
  flow(
    { ...contract(), status: 'Active', initialPaymentRequired: true } as ContractView,
    'Staff',
    ready,
  );
  await act(async () => {});
  expect(screen.getByText('Hợp đồng đã được kích hoạt')).toBeTruthy();
  expect(screen.queryByText('Thanh toán chung của phòng')).toBeNull();
});
it('reviews the PDF without exposing raw contract terms in the Staff preview step', () => {
  const draft = { ...contract(), status: 'Draft' } as ContractView;
  flow(draft, 'Staff');
  expect(screen.getByText('Private documents')).toBeTruthy();
  expect(screen.queryByText('Nội dung hợp đồng')).toBeNull();
  expect(screen.queryByText(draft.terms)).toBeNull();
});
it('does not offer Owner signing or financial controls to Staff', () => {
  flow(contract(), 'Staff');
  expect(screen.queryByRole('button', { name: 'Yêu cầu ký MySign' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Xác minh cọc ngân hàng' })).toBeNull();
});
it('releases with the verified linked signer, exact reviewed file and explicit confirmation, preventing double submission', async () => {
  let resolve!: (value: unknown) => void;
  state.signer.tenantUserId = 'tenant';
  state.request.mockImplementation(async (path: string) => {
    if (path.endsWith('/draft')) return reviewDraft();
    if (path.endsWith('/accounts')) return [{ id: 'tenant', label: 'Tenant tổng hợp' }];
    if (path.endsWith('/signing-review')) return { id: 'review', developmentOnly: true };
    if (path.endsWith('/release'))
      return new Promise((done) => {
        resolve = done;
      });
    throw new Error('Unexpected test request');
  });
  const released = vi.fn();
  render(
    <MainDraftSigningReview
      client={mainDraftClient(state.request)}
      draft={reviewDraft()}
      onReleased={released}
      onOpenPdf={vi.fn()}
    />,
  );
  const submit = screen.getByRole('button', {
    name: 'Chuyển sang chờ ký',
  }) as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  await screen.findByText('Viettel MySign · Tài khoản đã liên kết');
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(state.request.mock.calls.some(([path]) => path.endsWith('/accounts'))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Tạo bản PDF để kiểm tra' }));
  await screen.findByText('Private PDF review');
  expect(screen.queryByText(/Tài liệu Development/)).toBeNull();
  expect(submit.disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(submit);
  fireEvent.click(submit);
  await waitFor(() => expect(typeof resolve).toBe('function'));
  const calls = state.request.mock.calls.filter((call) => call[0].endsWith('/release'));
  expect(calls).toHaveLength(1);
  expect(JSON.parse(calls[0][1].body)).toEqual({
    tenantUserId: 'tenant',
    expectedVersion: 4,
    reviewedFileId: 'review',
    humanReviewed: true,
  });
  expect(released).not.toHaveBeenCalled();
  resolve({ id: 'draft' });
  await waitFor(() => expect(released).toHaveBeenCalledWith('draft'));
});
it('blocks review when the resident endpoint does not match the persisted representative', async () => {
  state.signer.id = 'unrelated';
  render(
    <MainDraftSigningReview
      client={mainDraftClient(state.request)}
      draft={reviewDraft()}
      onReleased={vi.fn()}
      onOpenPdf={vi.fn()}
    />,
  );
  await screen.findByText(mainDraftMessages.verified_contract_signer_required!);
  expect((screen.getByText('Tạo bản PDF để kiểm tra') as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(state.request).not.toHaveBeenCalled();
});
it('releases an Owner-reviewed new Tenant draft through the supported anonymous signing branch', async () => {
  state.request.mockImplementation(async (path: string) => {
    if (path.endsWith('/draft')) return reviewDraft();
    if (path.endsWith('/accounts')) return [];
    if (path.endsWith('/signing-review')) return { id: 'review', developmentOnly: true };
    if (path.endsWith('/release')) return { id: 'draft' };
    throw new Error('Unexpected test request');
  });
  const released = vi.fn();
  render(
    <MainDraftSigningReview
      client={mainDraftClient(state.request)}
      draft={reviewDraft()}
      onReleased={released}
      onOpenPdf={vi.fn()}
    />,
  );
  await screen.findByText('Email OTP · Chấp thuận nội bộ');
  fireEvent.click(screen.getByRole('button', { name: 'Tạo bản PDF để kiểm tra' }));
  await screen.findByText('Private PDF review');
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Chuyển sang chờ ký' }));
  await waitFor(() => expect(released).toHaveBeenCalledWith('draft'));
  const release = state.request.mock.calls.find(([path]) => path.endsWith('/release'))!;
  expect(JSON.parse(release[1].body)).toEqual({
    tenantUserId: null,
    expectedVersion: 4,
    reviewedFileId: 'review',
    humanReviewed: true,
  });
});
it('clears the reviewed document when the server Draft version changes before release', async () => {
  let currentVersion = 4;
  state.request.mockImplementation(async (path: string) => {
    if (path.endsWith('/draft')) return reviewDraft(currentVersion);
    if (path.endsWith('/accounts')) return [];
    if (path.endsWith('/signing-review')) return { id: 'review', developmentOnly: true };
    throw new Error('Unexpected mutation');
  });
  const changed = vi.fn();
  render(
    <MainDraftSigningReview
      client={mainDraftClient(state.request)}
      draft={reviewDraft()}
      onReleased={vi.fn()}
      onOpenPdf={vi.fn()}
      onDraftChanged={changed}
    />,
  );
  await screen.findByText('Email OTP · Chấp thuận nội bộ');
  fireEvent.click(screen.getByText('Tạo bản PDF để kiểm tra'));
  await screen.findByText('Private PDF review');
  fireEvent.click(screen.getByRole('checkbox'));
  currentVersion = 5;
  fireEvent.click(screen.getByText('Chuyển sang chờ ký'));
  await screen.findByText('Bản nháp đã thay đổi hoặc không còn ở trạng thái Draft. Hãy tải lại.');
  expect(changed).toHaveBeenCalledWith(expect.objectContaining({ version: 5 }));
  expect(state.request.mock.calls.some(([path]) => path.endsWith('/release'))).toBe(false);
  expect(screen.queryByText('Private PDF review')).toBeNull();
  expect((screen.getByText('Chuyển sang chờ ký') as HTMLButtonElement).disabled).toBe(true);
});
it('keeps a signing-review recovery action after integrity failure and requires a fresh confirmation', async () => {
  let generation = 0;
  state.request.mockImplementation(async (path: string) => {
    if (path.endsWith('/draft')) return reviewDraft();
    if (path.endsWith('/accounts')) return [];
    if (path.endsWith('/signing-review'))
      return { id: `review-${++generation}`, developmentOnly: true };
    throw new Error('Unexpected mutation');
  });
  render(
    <MainDraftSigningReview
      client={mainDraftClient(state.request)}
      draft={reviewDraft()}
      onReleased={vi.fn()}
      onOpenPdf={vi.fn()}
    />,
  );
  await screen.findByText('Email OTP · Chấp thuận nội bộ');
  fireEvent.click(screen.getByText('Tạo bản PDF để kiểm tra'));
  await screen.findByText('Private PDF review-1');
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByText('Fail private PDF'));
  expect(screen.getAllByText(mainDraftMessages.contract_document_integrity_failed!)).toHaveLength(
    1,
  );
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
  fireEvent.click(screen.getByText('Tạo lại PDF'));
  await screen.findByText('Private PDF review-2');
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
  expect((screen.getByText('Chuyển sang chờ ký') as HTMLButtonElement).disabled).toBe(true);
  expect(state.request.mock.calls.some(([path]) => path.endsWith('/release'))).toBe(false);
});
