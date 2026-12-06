import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import ContractTemplatesPage from './ContractTemplatesPage';

const mocks = vi.hoisted(() => ({
  client: {},
  request: vi.fn().mockResolvedValue({ items: [] }),
  list: vi.fn().mockResolvedValue([]),
  flags: vi.fn().mockResolvedValue({ mainEnabled: true, holdingEnabled: true }),
  file: vi.fn().mockResolvedValue(new Blob(['%PDF-synthetic'], { type: 'application/pdf' })),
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
  render(<ContractTemplatesPage />);
  await screen.findByText('Chưa có mẫu riêng. Tải file Word của bạn để bắt đầu.');
  fireEvent.click(screen.getByRole('button', { name: 'Xem PDF mẫu chuẩn' }));
  const dialog = await screen.findByRole('dialog');
  await waitFor(() => expect(within(dialog).getByTitle('PDF xem trước mẫu hợp đồng')).toBeTruthy());
  expect(mocks.file).toHaveBeenCalledWith('/defaults/Main/preview');
  expect(within(dialog).getByRole('button', { name: 'Tải PDF' })).toBeTruthy();
});
