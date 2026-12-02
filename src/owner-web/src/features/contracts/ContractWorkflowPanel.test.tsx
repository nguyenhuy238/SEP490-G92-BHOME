import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import {
  type ContractClient,
  type ContractView,
  type DepositVerification,
  type PreviewDocument,
} from '../../../../../packages/client-core/src/contracts';
import { ContractWorkflowPanel } from './components/detail/ContractWorkflowPanel';

const contract = {
  id: '00000000-0000-0000-0000-000000000001',
  kind: 'Main',
  status: 'Active',
  signatures: [],
} as unknown as ContractView;
const deposit: DepositVerification = {
  id: 'synthetic-deposit',
  amount: '3000000',
  bankTransactionReference: 'SYNTHETIC-BANK-REF',
  verificationReason: 'Đã đối chiếu sao kê',
  verifiedByUserId: 'synthetic-owner',
  verifiedAt: '2026-11-01T00:00:00Z',
};
const preview: PreviewDocument = {
  id: 'synthetic-pdf',
  contractId: contract.id,
  kind: 'Main',
  snapshotHash: 'synthetic-hash',
  templateId: 'synthetic-template',
  templateVersion: 1,
  developmentOnly: true,
  recordedAt: '2026-11-01T00:00:00Z',
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function setup() {
  const api = {
    versions: vi.fn<ContractClient['versions']>().mockResolvedValue([]),
    audit: vi.fn<ContractClient['audit']>().mockResolvedValue([]),
    deposits: vi.fn<ContractClient['deposits']>().mockResolvedValue([deposit]),
    previews: vi.fn<ContractClient['previews']>().mockResolvedValue([preview]),
    preview: vi.fn<ContractClient['preview']>(),
    mutate: vi.fn<ContractClient['mutate']>(),
  };
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const mount = () =>
    render(
      <QueryClientProvider client={cache}>
        <ContractWorkflowPanel api={api as unknown as ContractClient} contract={contract} />
      </QueryClientProvider>,
    );
  return { api, cache, mount };
}
const selectTab = (name: RegExp) => fireEvent.click(screen.getByRole('tab', { name }));

it('does not report zero or allow PDF creation before the first response', async () => {
  const { api, mount } = setup();
  const pendingDeposits = deferred<DepositVerification[]>();
  const pendingPreviews = deferred<PreviewDocument[]>();
  api.deposits.mockReturnValueOnce(pendingDeposits.promise);
  api.previews.mockReturnValueOnce(pendingPreviews.promise);
  mount();
  selectTab(/Cọc đã xác minh/);
  expect(screen.getByRole('tab', { name: 'Cọc đã xác minh (—)' })).toBeVisible();
  expect(screen.getByRole('progressbar', { name: 'Đang tải dữ liệu hợp đồng' })).toBeVisible();
  expect(screen.queryByText('Chưa có khoản cọc được xác minh.')).not.toBeInTheDocument();
  selectTab(/PDF xem trước/);
  expect(screen.getByRole('tab', { name: 'PDF xem trước (—)' })).toBeVisible();
  expect(screen.queryByText('Chưa tạo bản xem trước.')).not.toBeInTheDocument();
  const create = screen.getByRole('button', { name: 'Tạo / lấy bản PDF xem trước' });
  expect(create).toBeDisabled();
  fireEvent.click(create);
  expect(api.mutate).not.toHaveBeenCalled();
  await act(async () => {
    pendingPreviews.resolve([]);
    pendingDeposits.resolve([]);
  });
  await screen.findByText('Chưa tạo bản xem trước.');
  expect(create).toBeEnabled();
  selectTab(/Cọc đã xác minh/);
  expect(await screen.findByText('Chưa có khoản cọc được xác minh.')).toBeVisible();
  expect(screen.getByRole('tab', { name: 'Cọc đã xác minh (0)' })).toBeVisible();
});

it('keeps verified deposits visible even when the independent audit request fails', async () => {
  const { api, mount } = setup();
  api.audit.mockRejectedValueOnce({ status: 503 });
  mount();
  await screen.findByRole('alert');
  expect(screen.getByRole('tab', { name: 'Lịch sử (—)' })).toBeVisible();
  expect(screen.queryByText('Chưa có sự kiện.')).not.toBeInTheDocument();
  await screen.findByRole('tab', { name: 'Cọc đã xác minh (1)' });
  selectTab(/Cọc đã xác minh/);
  expect(screen.getByText(/SYNTHETIC-BANK-REF/)).toHaveTextContent('3.000.000');
  expect(screen.queryByText('Chưa có khoản cọc được xác minh.')).not.toBeInTheDocument();
  expect(api.deposits).toHaveBeenCalledWith(contract.id, expect.any(AbortSignal));
});

it('hides cached deposits during a refetch and after failure, then shows true zero only on successful retry', async () => {
  const { api, mount } = setup();
  mount();
  await screen.findByRole('tab', { name: 'Cọc đã xác minh (1)' });
  selectTab(/Cọc đã xác minh/);
  expect(screen.getByText(/SYNTHETIC-BANK-REF/)).toBeVisible();
  const refresh = deferred<DepositVerification[]>();
  api.deposits.mockReturnValueOnce(refresh.promise);
  fireEvent.click(screen.getByRole('button', { name: 'Tải lại tài liệu và lịch sử' }));
  await screen.findByRole('tab', { name: 'Cọc đã xác minh (—)' });
  expect(screen.queryByText(/SYNTHETIC-BANK-REF/)).not.toBeInTheDocument();
  expect(screen.queryByText('Chưa có khoản cọc được xác minh.')).not.toBeInTheDocument();
  await act(async () => refresh.reject({ status: 503 }));
  await screen.findByRole('alert');
  expect(screen.queryByText(/SYNTHETIC-BANK-REF/)).not.toBeInTheDocument();
  expect(screen.queryByText('Chưa có khoản cọc được xác minh.')).not.toBeInTheDocument();
  expect(screen.getByRole('tab', { name: 'Cọc đã xác minh (—)' })).toBeVisible();
  api.deposits.mockResolvedValueOnce([]);
  fireEvent.click(screen.getByRole('button', { name: 'Thử tải lại mục này' }));
  expect(await screen.findByText('Chưa có khoản cọc được xác minh.')).toBeVisible();
  expect(screen.getByRole('tab', { name: 'Cọc đã xác minh (0)' })).toBeVisible();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(api.deposits).toHaveBeenCalledTimes(3);
});

it('removes cached PDF actions during invalidation and keeps them unavailable after failed refetch', async () => {
  const { api, cache, mount } = setup();
  mount();
  await screen.findByRole('tab', { name: 'PDF xem trước (1)' });
  selectTab(/PDF xem trước/);
  expect(screen.getByRole('button', { name: 'Xem PDF' })).toBeEnabled();
  const refresh = deferred<PreviewDocument[]>();
  api.previews.mockReturnValueOnce(refresh.promise);
  void cache.invalidateQueries({
    queryKey: ['contract-workflow', contract.id, 'Active', '', 'previews'],
  });
  await screen.findByRole('tab', { name: 'PDF xem trước (—)' });
  expect(screen.queryByRole('button', { name: 'Xem PDF' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Tải PDF xem trước' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Tạo / lấy bản PDF xem trước' })).toBeDisabled();
  await act(async () => refresh.reject({ status: 503 }));
  await screen.findByRole('alert');
  expect(screen.queryByText('Chưa tạo bản xem trước.')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Xem PDF' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Tạo / lấy bản PDF xem trước' })).toBeDisabled();
  api.previews.mockResolvedValueOnce([preview]);
  fireEvent.click(screen.getByRole('button', { name: 'Thử tải lại mục này' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Xem PDF' })).toBeEnabled());
  expect(api.preview).not.toHaveBeenCalled();
  expect(api.mutate).not.toHaveBeenCalled();
});

it('discards PDF bytes that arrive after their document list has been invalidated', async () => {
  const { api, cache, mount } = setup();
  const createUrl = vi.fn(() => 'blob:synthetic-pdf');
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = createUrl;
      static revokeObjectURL = vi.fn();
    },
  );
  try {
    mount();
    await screen.findByRole('tab', { name: 'PDF xem trước (1)' });
    selectTab(/PDF xem trước/);
    const file = deferred<Blob>();
    api.preview.mockReturnValueOnce(file.promise);
    fireEvent.click(screen.getByRole('button', { name: 'Xem PDF' }));
    expect(api.preview).toHaveBeenCalledWith(contract.id, preview.id, expect.any(AbortSignal));
    const signal = api.preview.mock.calls[0][2]!;
    const refresh = deferred<PreviewDocument[]>();
    api.previews.mockReturnValueOnce(refresh.promise);
    void cache.invalidateQueries({ queryKey: ['contract-workflow', contract.id] });
    await waitFor(() => expect(signal.aborted).toBe(true));
    await act(async () => {
      file.resolve(new Blob(['synthetic'], { type: 'application/pdf' }));
      refresh.resolve([]);
    });
    await screen.findByText('Chưa tạo bản xem trước.');
    expect(createUrl).not.toHaveBeenCalled();
    expect(screen.queryByTitle('Bản PDF hợp đồng từ máy chủ')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Xem PDF' })).not.toBeInTheDocument();
  } finally {
    vi.unstubAllGlobals();
  }
});
