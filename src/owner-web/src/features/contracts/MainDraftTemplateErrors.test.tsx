import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { MainDraftDetailPanel } from './components/drafts/MainDraftDetailPanel';

const mock = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn(), generate: vi.fn(), quote: vi.fn() }));
vi.mock('./hooks/useContractsApi', () => ({ useMainDraftApi: () => mock }));
vi.mock('./hooks/useAdvanceRentQuote', () => ({
  useAdvanceRentQuote: () => mock.quote(),
}));
vi.mock('./components/drafts/MainDraftReleasePanel', () => ({ MainDraftReleasePanel: () => null }));
beforeEach(() => {
  vi.resetAllMocks();
  mock.quote.mockReturnValue({ loading: false, summary: null });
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
      blockers: [],
    },
  });
});
async function anniversaryDraft() {
  const draft = await mock.get();
  const summary = {
    rentPeriodVersion: 2,
    requestedPeriods: 1,
    paidPeriods: 0,
    maxPeriods: 12,
    registrationAllowed: true,
    mandatoryAmount: '6000000',
    optionalAmount: '0',
    totalAmount: '6000000',
    receivedAmount: '0',
    unusedAmount: '0',
    status: 'Registered',
    periods: [],
  };
  const preparation = { ...draft.preparation, blockers: [], advanceRent: summary };
  mock.get.mockResolvedValue({ ...draft, preparation });
  mock.quote.mockReturnValue({ loading: false, summary, preparation });
}

it.each(
  [
    'placeholder_data_required',
    'document_data_conflict',
    'placeholder_data_would_be_omitted',
  ].flatMap((code) => [1, 2].map((version) => ({ code, version }))),
)(
  'retains entered V$version draft data and version when saving fails with $code',
  async ({ code, version }) => {
    if (version === 2) await anniversaryDraft();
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
  },
);

it('blocks saving and previewing an edited V2 draft until its quote is refreshed', async () => {
  await anniversaryDraft();
  const { rerender } = render(<MainDraftDetailPanel id="draft" onChanged={vi.fn()} />);
  const notes = await screen.findByRole('textbox', { name: 'Ghi chú' });
  mock.quote.mockReturnValue({ loading: true, summary: null });
  fireEvent.change(notes, { target: { value: 'Nội dung đang chỉnh sửa' } });
  expect(screen.getByRole('button', { name: 'Lưu nháp' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Xem trước hợp đồng' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Lưu nháp' }));
  expect(mock.save).not.toHaveBeenCalled();
  expect(mock.generate).not.toHaveBeenCalled();
  await anniversaryDraft();
  rerender(<MainDraftDetailPanel id="draft" onChanged={vi.fn()} />);
  expect(screen.getByRole('button', { name: 'Lưu nháp' })).toBeEnabled();
  expect(notes).toHaveValue('Nội dung đang chỉnh sửa');
});
