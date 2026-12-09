import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { MainDraftDetailPanel } from './components/drafts/MainDraftDetailPanel';

const mock = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn(), generate: vi.fn() }));
vi.mock('./hooks/useContractsApi', () => ({ useMainDraftApi: () => mock }));
vi.mock('./hooks/useAdvanceRentQuote', () => ({
  useAdvanceRentQuote: () => ({ loading: false, summary: null }),
}));
vi.mock('./components/drafts/MainDraftReleasePanel', () => ({ MainDraftReleasePanel: () => null }));
beforeEach(() => {
  vi.resetAllMocks();
  mock.get.mockResolvedValue({
    id: 'draft',
    version: 3,
    status: 'Draft',
    input: {
      startDate: '2026-12-01',
      endDate: '2027-12-01',
      tenantPhone: '0900000000',
      tenantPlaceOfIssue: '',
      notes: 'Ghi chú đã nhập',
    },
    preparation: {
      locationName: 'Cơ sở tổng hợp',
      roomNumber: 'P-01',
      residents: [],
      charges: [],
      securityDeposit: '3000000',
    },
  });
});
it.each([
  'placeholder_data_required',
  'document_data_conflict',
  'placeholder_data_would_be_omitted',
])('retains entered draft data and version when saving fails with %s', async (code) => {
  mock.save.mockRejectedValue({ code: `contract_template_${code}`, status: 409 });
  const changed = vi.fn();
  render(<MainDraftDetailPanel id="draft" onChanged={changed} />);
  const notes = await screen.findByRole('textbox', { name: 'Ghi chú' });
  fireEvent.change(notes, { target: { value: 'Nội dung đang chỉnh sửa' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu nháp' }));
  expect(await screen.findByRole('alert')).not.toHaveTextContent('contract_template_');
  expect(notes).toHaveValue('Nội dung đang chỉnh sửa');
  expect(changed).not.toHaveBeenCalled();
  expect(mock.generate).not.toHaveBeenCalled();
  expect(mock.save).toHaveBeenCalledWith(
    'draft',
    expect.objectContaining({ notes: 'Nội dung đang chỉnh sửa', expectedVersion: 3 }),
    expect.any(String),
  );
  await waitFor(() => expect(screen.getByRole('button', { name: 'Lưu nháp' })).toBeEnabled());
});
