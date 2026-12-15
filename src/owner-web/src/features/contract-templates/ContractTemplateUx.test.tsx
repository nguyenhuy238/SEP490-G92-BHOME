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
  standard: vi.fn(),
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

it('blocks preview from checklist metadata even if the version has no validation entries and every required field passed', async () => {
  mocks.checklist.mockResolvedValue({
    fileName: 'test.docx',
    contractType: 'Holding',
    status: 'Draft',
    canPreview: false,
    canConfirm: false,
    requiredPassed: 22,
    requiredTotal: 22,
    errorCount: 1,
    warningCount: 0,
    fields: [],
    documentIssues: [
      {
        state: 'DataUnavailable',
        name: 'Nơi cấp CCCD người thuê',
        group: 'Cần kiểm tra',
        location: 'Đoạn 23',
        blocking: true,
        severity: 'Error',
        explanation: 'Chưa có nguồn dữ liệu phù hợp.',
        correction: {
          type: 'UnsupportedSource',
          reason: '',
          instruction: '',
          example: null,
          stage: 'Upload',
        },
      },
    ],
  });
  render(
    <MemoryRouter initialEntries={['/?type=Holding']}>
      <ContractTemplatesPage />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Chi tiết' }));
  expect(await screen.findByText('Nơi cấp CCCD người thuê — Chưa hỗ trợ')).toBeVisible();
  expect(mocks.preview).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Tiếp tục xác nhận' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Tải lên mẫu đã sửa' })).toBeEnabled();
});

it('loads guidance on demand and retries without discarding the selected upload file or name', async () => {
  mocks.standard
    .mockRejectedValueOnce(new Error('Không tải được hướng dẫn.'))
    .mockResolvedValue({ contractType: 'Main', fields: [] });
  render(
    <MemoryRouter>
      <ContractTemplatesPage />
    </MemoryRouter>,
  );
  const add = await screen.findByRole('button', { name: 'Thêm mẫu' });
  await waitFor(() => expect(add).toBeEnabled());
  fireEvent.click(add);
  fireEvent.change(screen.getByRole('textbox', { name: /Tên mẫu/ }), {
    target: { value: 'Mẫu đang soạn' },
  });
  expect(mocks.standard).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Thông tin BHOME hỗ trợ' }));
  expect(await screen.findByText('Không tải được hướng dẫn.')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
  await waitFor(() => expect(mocks.standard).toHaveBeenCalledTimes(2));
  fireEvent.click(screen.getByRole('button', { name: 'Đóng hướng dẫn' }));
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: /Tên mẫu/ })).toHaveValue('Mẫu đang soạn'),
  );
});

it('offers a checklist retry after an API failure without pretending that validation completed', async () => {
  mocks.checklist.mockRejectedValueOnce(new Error('Chưa tải được thông tin kiểm tra.'));
  render(
    <MemoryRouter>
      <ContractTemplatesPage />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Chi tiết' }));
  const retry = await screen.findByRole('button', { name: 'Tải lại kết quả kiểm tra' });
  await waitFor(() => expect(retry).toBeEnabled());
  expect(screen.getByText('Chưa tải được kết quả kiểm tra mẫu.')).toBeVisible();
  expect(mocks.preview).not.toHaveBeenCalled();
  fireEvent.click(retry);
  await screen.findByText('Mẫu hợp đồng đã vượt qua kiểm tra.');
  await waitFor(() => expect(mocks.preview).toHaveBeenCalledOnce());
});

it('downloads the original Word from its authenticated endpoint without confirming or applying the version', async () => {
  const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  render(
    <MemoryRouter>
      <ContractTemplatesPage />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Chi tiết' }));
  const button = await screen.findByRole('button', { name: 'Tải Word gốc' });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  await waitFor(() => expect(mocks.file).toHaveBeenCalledWith('/versions/version/original'));
  await waitFor(() => expect(download).toHaveBeenCalledOnce());
  expect((download.mock.contexts[0] as HTMLAnchorElement).download).toBe('hop-dong-goc.docx');
  expect(mocks.confirm).not.toHaveBeenCalled();
  expect(mocks.assign).not.toHaveBeenCalled();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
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

it.each(['Main', 'Holding'])(
  'shows blocking corrections without allowing preview or confirmation for %s',
  async (kind) => {
    const issue = { code: 'missing', message: 'Thiếu thời điểm bàn giao', blocking: true };
    mocks.list.mockResolvedValue([
      {
        id: 'library',
        name: 'Mẫu lỗi',
        versions: [
          {
            id: 'version',
            templateId: 'library',
            versionNumber: 2,
            status: 'Draft',
            createdAt: '2026-12-09',
            sha256: '',
            previewHash: null,
            validation: [issue],
          },
        ],
      },
    ]);
    mocks.checklist.mockResolvedValue({
      fileName: 'invalid.docx',
      contractType: kind,
      status: 'Draft',
      canPreview: false,
      canConfirm: false,
      requiredPassed: 7,
      requiredTotal: 8,
      errorCount: 1,
      warningCount: 0,
      fields: [],
      documentIssues: [
        {
          name: 'Thời điểm bàn giao',
          explanation: issue.message,
          location: 'Mục bàn giao',
          blocking: true,
          resolution: 'Bổ sung thời điểm bàn giao rồi tải lại.',
        },
      ],
    });
    render(
      <MemoryRouter initialEntries={[`/?type=${kind}`]}>
        <ContractTemplatesPage />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Chi tiết' }));
    await screen.findByText('Mẫu hợp đồng cần chỉnh sửa.');
    expect(screen.getAllByText('Bổ sung thời điểm bàn giao rồi tải lại.')[0]).toBeVisible();
    expect(mocks.preview).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Tiếp tục xác nhận' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Tải lên mẫu đã sửa' }));
    expect(screen.getByRole('button', { name: 'Tải lên và kiểm tra' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Tải lên mẫu đã sửa' })).toBeNull();
  },
);

it('recovers from a failed preview without confirming stale evidence', async () => {
  mocks.preview.mockRejectedValueOnce(new Error('Không tạo được PDF. Vui lòng thử lại.'));
  render(
    <MemoryRouter>
      <ContractTemplatesPage />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Chi tiết' }));
  await within(screen.getByRole('dialog')).findByText('Không tạo được PDF. Vui lòng thử lại.');
  expect(screen.getByRole('button', { name: 'Tiếp tục xác nhận' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Tạo / thử lại PDF xem trước' }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Xem trước hợp đồng' })).toBeEnabled(),
  );
  expect(mocks.preview).toHaveBeenCalledTimes(2);
  expect(mocks.confirm).not.toHaveBeenCalled();
});

it('reloads a conflicting assignment and requires a fresh explicit choice', async () => {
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
  mocks.assign.mockRejectedValueOnce({ status: 409 });
  render(
    <MemoryRouter>
      <ContractTemplatesPage />
    </MemoryRouter>,
  );
  await screen.findByText('Đang áp dụng: v1');
  fireEvent.click(screen.getByRole('tab', { name: 'Cấu hình theo cơ sở' }));
  fireEvent.click(screen.getByRole('button', { name: 'Thay đổi mẫu' }));
  fireEvent.mouseDown(screen.getByRole('combobox'));
  fireEvent.click(screen.getByRole('option', { name: 'Mẫu mặc định BHOME' }));
  fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
  await within(screen.getByRole('dialog')).findByText(
    'Cấu hình đã được thay đổi. Dữ liệu mới nhất đã được tải lại; hãy chọn và xác nhận lại.',
  );
  expect(screen.getByRole('button', { name: 'Áp dụng' })).toBeDisabled();
  expect(mocks.assign).toHaveBeenCalledTimes(1);
});

it('keeps a rejected archive visible with its server error inside the dialog', async () => {
  mocks.list.mockResolvedValue([
    {
      id: 'library',
      name: 'Mẫu đang áp dụng',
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
  mocks.archive.mockRejectedValueOnce(
    new Error('Phiên bản đang áp dụng cho cơ sở không thể lưu trữ.'),
  );
  render(
    <MemoryRouter>
      <ContractTemplatesPage />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Thao tác mẫu Mẫu đang áp dụng' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Lưu trữ' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Lưu trữ' }));
  expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent(
    'Phiên bản đang áp dụng cho cơ sở không thể lưu trữ.',
  );
  expect(mocks.archive).toHaveBeenCalledExactlyOnceWith('version');
});
