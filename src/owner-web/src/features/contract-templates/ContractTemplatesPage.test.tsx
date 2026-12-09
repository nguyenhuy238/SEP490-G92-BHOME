import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import ContractTemplatesPage from './ContractTemplatesPage';
import { MemoryRouter } from 'react-router';

const mocks = vi.hoisted(() => ({
  client: {},
  request: vi.fn().mockResolvedValue({ items: [] }),
  list: vi.fn(),
  remove: vi.fn(),
  recognition: vi.fn().mockResolvedValue([]),
  checklist: vi.fn(),
  preview: vi.fn(),
  file: vi.fn(),
  assignment: vi.fn(),
  assign: vi.fn(),
  confirm: vi.fn(),
  archive: vi.fn(),
  flags: vi.fn().mockResolvedValue({ mainEnabled: true, holdingEnabled: true }),
}));
vi.mock('../../../../../packages/client-core/src/auth', () => ({
  useAuth: () => ({ client: mocks.client }),
}));
vi.mock('../../../../../packages/client-core/src/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../packages/client-core/src/api')>()),
  createApiClient: () => mocks.request,
  getUserFriendlyMessage: (error: Error) => error.message,
}));
vi.mock('./templateApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./templateApi')>()),
  templateApi: () => mocks,
}));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.request.mockResolvedValue({ items: [] });
  mocks.checklist.mockResolvedValue({
    fileName: 'test.docx',
    contractType: 'Main',
    status: 'Draft',
    canPreview: true,
    canConfirm: true,
    requiredPassed: 24,
    requiredTotal: 24,
    errorCount: 0,
    warningCount: 0,
    fields: [],
    documentIssues: [],
  });
  mocks.preview.mockResolvedValue({ templateHash: 'template', previewHash: 'preview' });
  mocks.file.mockResolvedValue(new Blob(['synthetic PDF'], { type: 'application/pdf' }));
  mocks.confirm.mockResolvedValue(undefined);
  mocks.assign.mockResolvedValue(undefined);
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:preview');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  mocks.list.mockResolvedValue([
    {
      id: 'library',
      name: 'Mẫu thử nghiệm',
      versions: [
        {
          id: 'version',
          templateId: 'library',
          versionNumber: 1,
          status: 'Draft',
          sha256: '',
          previewHash: null,
          createdAt: '2026-12-04T00:00:00Z',
          validation: [],
        },
      ],
    },
  ]);
  mocks.remove.mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('does not preview or offer confirmation when the backend reports blocking issues', async () => {
  mocks.list.mockResolvedValue([
    {
      id: 'library',
      name: 'Mẫu thiếu điều kiện',
      versions: [
        {
          id: 'version',
          templateId: 'library',
          versionNumber: 1,
          status: 'Draft',
          sha256: '',
          previewHash: null,
          createdAt: '2026-12-06T00:00:00Z',
          validation: [{ code: 'recognition_field_missing', blocking: true }],
        },
      ],
    },
  ]);
  mocks.checklist.mockResolvedValue({
    fileName: 'missing.docx',
    contractType: 'Main',
    status: 'Draft',
    canPreview: false,
    canConfirm: false,
    requiredPassed: 21,
    requiredTotal: 24,
    errorCount: 3,
    warningCount: 0,
    fields: [],
    documentIssues: [],
  });
  render(
    <MemoryRouter>
      <ContractTemplatesPage />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Chi tiết' }));
  expect((await screen.findAllByText(/21\/24 thông tin bắt buộc/))[0]).toBeInTheDocument();
  expect(mocks.preview).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Tiếp tục xác nhận' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Tải lên mẫu đã sửa' })).toBeInTheDocument();
});

it('requires confirmation and cancel leaves the version unchanged; default template has no delete action', async () => {
  render(
    <MemoryRouter>
      <ContractTemplatesPage />
    </MemoryRouter>,
  );
  await screen.findByText('Mẫu thử nghiệm');
  expect(screen.queryByRole('button', { name: 'Xóa' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Thao tác mẫu Mẫu thử nghiệm' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Xóa' }));
  expect(mocks.remove).not.toHaveBeenCalled();
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Hủy' }));
  expect(mocks.remove).not.toHaveBeenCalled();
});

it('deletes exactly the selected version and reloads the library after success', async () => {
  render(
    <MemoryRouter>
      <ContractTemplatesPage />
    </MemoryRouter>,
  );
  await screen.findByText('Mẫu thử nghiệm');
  fireEvent.click(screen.getByRole('button', { name: 'Thao tác mẫu Mẫu thử nghiệm' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Xóa' }));
  mocks.list.mockResolvedValue([]);
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', { name: 'Xóa phiên bản' }),
  );
  await screen.findByText('Đã xóa phiên bản mẫu khỏi thư viện.');
  expect(mocks.remove).toHaveBeenCalledExactlyOnceWith('version');
  expect(
    await screen.findByText('Chưa có mẫu riêng. Tải file Word của bạn để bắt đầu.'),
  ).toBeTruthy();
});

it('keeps the confirmation and version visible when the backend rejects deletion', async () => {
  mocks.remove.mockRejectedValue(new Error('Mẫu đang áp dụng cho cơ sở.'));
  render(
    <MemoryRouter>
      <ContractTemplatesPage />
    </MemoryRouter>,
  );
  await screen.findByText('Mẫu thử nghiệm');
  fireEvent.click(screen.getByRole('button', { name: 'Thao tác mẫu Mẫu thử nghiệm' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Xóa' }));
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', { name: 'Xóa phiên bản' }),
  );
  expect(
    await within(screen.getByRole('dialog')).findByText('Mẫu đang áp dụng cho cơ sở.'),
  ).toBeTruthy();
  expect(screen.getByText('Mẫu thử nghiệm')).toBeTruthy();
});

it.each(['Main', 'Holding'])(
  'requires a loaded PDF and both explicit acknowledgements for %s',
  async (kind) => {
    render(
      <MemoryRouter initialEntries={[`/?type=${kind}`]}>
        <ContractTemplatesPage />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Chi tiết' }));
    await screen.findByText('Mẫu hợp đồng đã vượt qua kiểm tra.');
    expect(screen.getByText('Xem chi tiết kiểm tra').closest('details')).not.toHaveAttribute(
      'open',
    );
    expect(screen.getByRole('button', { name: 'Tiếp tục xác nhận' })).toBeDisabled();
    fireEvent.click(await screen.findByRole('button', { name: 'Xem trước hợp đồng' }));
    const frame = await screen.findByTitle('PDF xem trước mẫu hợp đồng');
    expect(frame.getAttribute('src')).toContain('toolbar=1');
    expect(screen.queryByRole('button', { name: 'Trang sau' })).toBeNull();
    fireEvent.load(frame);
    fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục xác nhận' }));
    const confirm = await screen.findByRole('button', { name: 'Xác nhận mẫu' });
    expect(confirm).toBeDisabled();
    const checks = screen.getAllByRole('checkbox');
    expect(checks.every((c) => !(c as HTMLInputElement).checked)).toBe(true);
    fireEvent.click(checks[0]);
    expect(confirm).toBeDisabled();
    fireEvent.click(checks[1]);
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(mocks.confirm).toHaveBeenCalledExactlyOnceWith('version', {
        templateHash: 'template',
        previewHash: 'preview',
      }),
    );
    expect(mocks.assign).not.toHaveBeenCalled();
  },
);

it('groups versions by backend ID, shows the applied version and keeps history on demand', async () => {
  const base = {
    templateId: 'library',
    status: 'Confirmed',
    sha256: '',
    previewHash: '',
    createdAt: '2026-12-06',
    validation: [],
  };
  mocks.list.mockResolvedValue([
    {
      id: 'library',
      name: 'Mẫu riêng',
      versions: [
        { ...base, id: 'v1', versionNumber: 1 },
        { ...base, id: 'v2', versionNumber: 2 },
      ],
    },
    {
      id: 'other',
      name: 'Mẫu riêng',
      versions: [{ ...base, templateId: 'other', id: 'v3', versionNumber: 1 }],
    },
  ]);
  mocks.request.mockResolvedValue({
    items: [{ id: 'location', name: 'Cơ sở thử', isActive: true }],
  });
  mocks.assignment.mockResolvedValue({ templateVersionId: 'v1', isDefault: false, revision: 7 });
  render(
    <MemoryRouter>
      <ContractTemplatesPage />
    </MemoryRouter>,
  );
  await screen.findByText('Đang áp dụng: v1');
  expect(screen.getAllByRole('button', { name: 'Chi tiết' })).toHaveLength(2);
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getAllByRole('button', { name: 'Thao tác mẫu Mẫu riêng' })[0]);
  fireEvent.click(screen.getByRole('menuitem', { name: 'Lịch sử phiên bản' }));
  expect(await screen.findByRole('button', { name: 'Thao tác phiên bản 1' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Thao tác phiên bản 2' })).toBeTruthy();
});

it.each(['Main', 'Holding'])(
  'applies only an explicit changed location choice with the server revision for %s',
  async (kind) => {
    mocks.request.mockResolvedValue({
      items: [{ id: 'location', name: 'Cơ sở thử', isActive: true }],
    });
    mocks.assignment.mockResolvedValue({
      templateVersionId: 'version',
      isDefault: false,
      revision: 7,
    });
    mocks.list.mockResolvedValue([
      {
        id: 'library',
        name: 'Mẫu thử nghiệm',
        versions: [
          {
            id: 'version',
            templateId: 'library',
            versionNumber: 1,
            status: 'Confirmed',
            sha256: '',
            previewHash: '',
            createdAt: '2026-12-06',
            validation: [],
          },
        ],
      },
    ]);
    render(
      <MemoryRouter initialEntries={[`/?type=${kind}`]}>
        <ContractTemplatesPage />
      </MemoryRouter>,
    );
    await screen.findByText('Đang áp dụng: v1');
    fireEvent.click(screen.getByRole('tab', { name: 'Cấu hình theo cơ sở' }));
    expect(screen.queryByRole('combobox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Thay đổi mẫu' }));
    expect(screen.getByRole('button', { name: 'Áp dụng' })).toBeDisabled();
    fireEvent.mouseDown(screen.getByRole('combobox'));
    fireEvent.click(screen.getByRole('option', { name: 'Mẫu mặc định BHOME' }));
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    await waitFor(() =>
      expect(mocks.assign).toHaveBeenCalledExactlyOnceWith('location', kind, 'default', 7),
    );
    await screen.findByText('Đã cập nhật mẫu hợp đồng cho cơ sở.');
  },
);

it('keeps template detail usable inside the unified configuration page', async () => {
  render(
    <MemoryRouter>
      <ContractTemplatesPage embedded />
    </MemoryRouter>,
  );
  expect(screen.queryByRole('heading', { name: 'Mẫu hợp đồng' })).toBeNull();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Thêm mẫu' })).toBeEnabled());
  fireEvent.click(await screen.findByRole('button', { name: 'Chi tiết' }));
  expect(await screen.findByText('Mẫu hợp đồng đã vượt qua kiểm tra.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Xem trước hợp đồng' })).toBeEnabled();
});

it('preserves the detail flow and requires the new explicit warning acknowledgement', async () => {
  const data = await mocks.list();
  data[0].versions[0].validation = [
    { code: 'optional_warning', severity: 'Warning', blocking: false },
  ];
  mocks.list.mockResolvedValue(data);
  render(
    <MemoryRouter>
      <ContractTemplatesPage embedded />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Chi tiết' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Xem trước hợp đồng' }));
  fireEvent.load(await screen.findByTitle('PDF xem trước mẫu hợp đồng'));
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục xác nhận' }));
  const confirm = await screen.findByRole('button', { name: 'Xác nhận mẫu' });
  const checks = screen.getAllByRole('checkbox');
  fireEvent.click(checks[0]);
  fireEvent.click(checks[1]);
  expect(confirm).toBeDisabled();
  expect(mocks.confirm).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox', { name: /chấp nhận các cảnh báo/ }));
  expect(confirm).toBeEnabled();
  fireEvent.click(confirm);
  await waitFor(() =>
    expect(mocks.confirm).toHaveBeenCalledExactlyOnceWith(
      'version',
      { templateHash: 'template', previewHash: 'preview' },
      true,
    ),
  );
});
