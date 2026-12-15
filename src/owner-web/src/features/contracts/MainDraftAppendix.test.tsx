import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { MainDraftDetailPanel } from './components/drafts/MainDraftDetailPanel';
import type { MainDraftView } from '../../../../../packages/client-core/src/mainDrafts';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  prepare: vi.fn(),
  addAppendix: vi.fn(),
  removeAppendix: vi.fn(),
}));
vi.mock('./hooks/useContractsApi', () => ({ useMainDraftApi: () => api }));
vi.mock('./components/drafts/MainDraftReleasePanel', () => ({
  MainDraftReleasePanel: ({ disabled, draft }: { disabled: boolean; draft: MainDraftView }) => (
    <button disabled={disabled}>Duyệt phiên bản {draft.version}</button>
  ),
}));

const draft: MainDraftView = {
  id: 'draft',
  status: 'Draft',
  version: 7,
  input: {
    roomId: 'room',
    representativeResidentId: 'resident',
    residentIds: ['resident'],
    startDate: '2026-11-01',
    endDate: '2027-01-31',
    notes: '',
    tenantPhone: '0900000001',
    tenantPlaceOfIssue: 'Nơi cấp kiểm thử',
    expectedVersion: 6,
  },
  preparation: {
    roomId: 'room',
    locationId: 'location',
    locationName: 'Cơ sở kiểm thử',
    roomNumber: '101',
    address: 'Địa chỉ kiểm thử',
    effectiveOn: '2026-11-01',
    residents: [],
    charges: [],
    securityDeposit: '3000000',
    paymentTerms: 'Chuyển khoản',
    ownerName: 'Owner thử',
    blockers: [],
  },
};

it('requires adding the selected PDF before review and refreshes the version after upload and removal', async () => {
  const appendix = {
    fileId: 'appendix',
    name: 'rules.pdf',
    sourceHash: 'source',
    fileHash: 'flattened',
    pageCount: 2,
    length: 1000,
  };
  api.get
    .mockResolvedValueOnce(draft)
    .mockResolvedValueOnce({
      ...draft,
      version: 8,
      appendices: [appendix],
    })
    .mockResolvedValueOnce({ ...draft, version: 9, appendices: [] });
  api.prepare.mockResolvedValue(draft.preparation);
  api.addAppendix.mockResolvedValue({ version: 8, appendices: [appendix] });
  api.removeAppendix.mockResolvedValue({ version: 9, appendices: [] });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  try {
    render(<MainDraftDetailPanel id="draft" onChanged={vi.fn()} />);
    expect(await screen.findByRole('button', { name: 'Duyệt phiên bản 7' })).toBeEnabled();
    const file = new File(['%PDF-test'], 'rules.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText('Tệp phụ lục PDF'), { target: { files: [file] } });
    expect(screen.getByRole('button', { name: 'Duyệt phiên bản 7' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Thêm phụ lục' }));
    await waitFor(() =>
      expect(api.addAppendix).toHaveBeenCalledWith('draft', 7, file, expect.any(String)),
    );
    expect(await screen.findByText('rules.pdf · 2 trang')).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Duyệt phiên bản 8' })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Bỏ phụ lục' }));
    await waitFor(() =>
      expect(api.removeAppendix).toHaveBeenCalledWith('draft', 'appendix', 8, expect.any(String)),
    );
    expect(await screen.findByText('Chưa có phụ lục.')).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Duyệt phiên bản 9' })).toBeEnabled(),
    );
  } finally {
    confirm.mockRestore();
  }
});
