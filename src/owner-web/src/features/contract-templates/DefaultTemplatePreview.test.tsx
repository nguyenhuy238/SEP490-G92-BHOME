import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import ContractTemplatesPage from './ContractTemplatesPage';
import { MemoryRouter } from 'react-router';

const mocks = vi.hoisted(() => ({
  client: {},
  request: vi.fn().mockResolvedValue({ items: [] }),
  list: vi.fn().mockResolvedValue([]),
  flags: vi.fn().mockResolvedValue({ mainEnabled: true, holdingEnabled: true }),
  file: vi.fn().mockResolvedValue(new Blob(['%PDF-synthetic'], { type: 'application/pdf' })),
  upload: vi.fn(),
}));
vi.mock('../../../../../packages/client-core/src/auth', () => ({
  useAuth: () => ({ client: mocks.client }),
}));
vi.mock('../../../../../packages/client-core/src/api', () => ({
  createApiClient: () => mocks.request,
  getUserFriendlyMessage: (error: Error) => error.message,
}));
vi.mock('./templateApi', () => ({ templateApi: () => mocks }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('shows the default PDF without a selected custom version', async () => {
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = vi.fn(() => 'blob:synthetic-default-preview');
      static revokeObjectURL = vi.fn();
    },
  );
  render(
    <MemoryRouter>
      <ContractTemplatesPage />
    </MemoryRouter>,
  );
  await screen.findByText('Chưa có mẫu riêng. Tải file Word của bạn để bắt đầu.');
  fireEvent.click(screen.getByRole('button', { name: 'Xem PDF mẫu chuẩn' }));
  const dialog = await screen.findByRole('dialog');
  await waitFor(() => expect(within(dialog).getByTitle('PDF xem trước mẫu hợp đồng')).toBeTruthy());
  expect(mocks.file).toHaveBeenCalledWith('/defaults/Main/preview');
  expect(within(dialog).getByRole('button', { name: 'Tải PDF' })).toBeTruthy();
});

function renderHolding() {
  render(
    <MemoryRouter initialEntries={['/configuration/contract-templates?type=Holding']}>
      <ContractTemplatesPage />
    </MemoryRouter>,
  );
}

it('opens the Holding library directly and downloads its standard DOCX', async () => {
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:holding-docx');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  renderHolding();
  await screen.findByText('Chưa có mẫu riêng. Tải file Word của bạn để bắt đầu.');
  expect(screen.getByRole('tab', { name: 'Hợp đồng giữ chỗ' }).getAttribute('aria-selected')).toBe(
    'true',
  );
  expect(mocks.list).toHaveBeenCalledWith('Holding');
  fireEvent.click(screen.getByRole('button', { name: 'Tải mẫu chuẩn BHOME' }));
  await waitFor(() => expect(mocks.file).toHaveBeenCalledWith('/defaults/Holding/file'));
  await waitFor(() => expect(click).toHaveBeenCalledOnce());
  expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('BHOME-Holding.docx');
  click.mockRestore();
});

it('uploads a Holding template and keeps the form available after an API rejection', async () => {
  mocks.upload.mockRejectedValueOnce(new Error('Không có quyền tải mẫu lên.'));
  renderHolding();
  await screen.findByText('Chưa có mẫu riêng. Tải file Word của bạn để bắt đầu.');
  fireEvent.click(screen.getByRole('button', { name: 'Thêm mẫu' }));
  const dialog = screen.getByRole('dialog');
  fireEvent.change(within(dialog).getByRole('textbox', { name: /Tên mẫu/ }), {
    target: { value: 'Mẫu giữ chỗ' },
  });
  const file = new File(['synthetic-docx'], 'giu-cho.docx');
  fireEvent.change(dialog.querySelector('input[type="file"]')!, { target: { files: [file] } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Tải lên và kiểm tra' }));
  await waitFor(() =>
    expect(mocks.upload).toHaveBeenCalledWith('Holding', 'Mẫu giữ chỗ', file, undefined),
  );
  await within(dialog).findByText('Không có quyền tải mẫu lên.');
  expect(within(dialog).getByRole('textbox', { name: /Tên mẫu/ })).toHaveValue('Mẫu giữ chỗ');
  expect(within(dialog).getByRole('button', { name: 'Tải lên và kiểm tra' })).toBeEnabled();
});

it('rejects a non-DOCX Holding upload before calling the API', async () => {
  renderHolding();
  await screen.findByText('Chưa có mẫu riêng. Tải file Word của bạn để bắt đầu.');
  fireEvent.click(screen.getByRole('button', { name: 'Thêm mẫu' }));
  const dialog = screen.getByRole('dialog');
  fireEvent.change(dialog.querySelector('input[type="file"]')!, {
    target: { files: [new File(['synthetic'], 'giu-cho.pdf')] },
  });
  await within(dialog).findByText('Chọn file DOCX không quá 5 MB.');
  expect(within(dialog).getByRole('button', { name: 'Tải lên và kiểm tra' })).toBeDisabled();
  expect(mocks.upload).not.toHaveBeenCalled();
});
