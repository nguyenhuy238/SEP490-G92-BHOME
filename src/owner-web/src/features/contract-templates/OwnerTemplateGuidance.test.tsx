import backendCases from '../../../../../tests/fixtures/contract-template-guidance/backend-cases.json';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Checklist, Kind, Standard } from './templateApi';
import { validationResultModel } from './validationResultModel';
import { TemplateChecklistView } from './TemplateChecklistView';
import { SupportedTemplateInformation } from './SupportedTemplateInformation';
import { templateOperationMessage } from './ownerTemplateMessages';

const fixture = (id: string): Checklist =>
  structuredClone(backendCases.checklists[id as keyof typeof backendCases.checklists]) as Checklist;
const catalog = backendCases.catalog;
const standard = (kind: Kind): Standard => ({
  contractType: kind,
  introduction: '',
  // C# audit serializer preserves PascalCase; the HTTP JSON contract is camelCase.
  fields: catalog.flatMap((f) =>
    f.standard
      .filter((s) => s.kind === kind)
      .map(
        (s) =>
          Object.fromEntries(
            Object.entries(s.field).map(([key, value]) => [
              key[0].toLowerCase() + key.slice(1),
              value,
            ]),
          ) as unknown as Standard['fields'][number],
      ),
  ),
});
afterEach(cleanup);

it('shows a Holding required-field failure without assuming Main totals', () => {
  const data = fixture('TC-02');
  const missing = fixture('TC-03').fields.find((f) => f.fieldId === 'Room.Number')!;
  data.fields = data.fields.map((f) => (f.fieldId === missing.fieldId ? missing : f));
  data.requiredPassed = data.requiredTotal - 1;
  data.canPreview = false;
  data.canConfirm = false;
  data.status = 'Draft';
  data.errorCount = 1;
  render(<TemplateChecklistView value={data} />);
  expect(screen.getByText(/BHOME chưa nhận diện được thông tin Số phòng/)).toBeVisible();
  expect(
    screen.getByText(new RegExp(`${data.requiredPassed}/${data.requiredTotal}`)),
  ).toBeVisible();
});

it('keeps an unsupported request without a colon identified by backend metadata', () => {
  const data = fixture('TC-04');
  data.documentIssues[0].originalText = 'Người bảo lãnh ................';
  render(<TemplateChecklistView value={data} />);
  expect(screen.getByText('Người bảo lãnh — Chưa hỗ trợ')).toBeVisible();
  expect(screen.getByText('“Người bảo lãnh ................”')).toBeVisible();
});

it('keeps a backend refusal blocked when detailed errors are unavailable', () => {
  const data = fixture('TC-26');
  data.fields = [];
  data.documentIssues = [];
  render(<TemplateChecklistView value={data} />);
  expect(screen.getByText(/Kết quả chưa có đủ chi tiết/)).toBeVisible();
  expect(screen.getByText('Mẫu hợp đồng cần chỉnh sửa.')).toBeVisible();
});

it.each(Array.from({ length: 27 }, (_, index) => `TC-${String(index + 1).padStart(2, '0')}`))(
  'retains all backend error and warning identities for %s',
  (id) => {
    const data = fixture(id);
    const result = validationResultModel(data);
    const issues = [...data.documentIssues, ...data.fields.flatMap((f) => f.issues)];
    for (const issue of issues.filter((i) => i.blocking || i.severity === 'Warning'))
      expect(
        [...result.errors, ...result.warnings].some(
          (p) => p.location === issue.location && p.originalText === issue.originalText,
        ),
      ).toBe(true);
    expect(result.errors.length > 0).toBe(data.errorCount > 0);
  },
);

it('keeps a fully populated Holding template blocked for unsupported tenant identity place', () => {
  const data = fixture('TC-26');
  expect(data.requiredPassed).toBe(data.requiredTotal);
  render(<TemplateChecklistView value={data} />);
  expect(screen.getByText('Nơi cấp CCCD người thuê — Chưa hỗ trợ')).toBeVisible();
  expect(screen.getByText(/Nếu thông tin này cần thiết/)).toBeVisible();
  expect(screen.getByText('Mẫu hợp đồng cần chỉnh sửa.')).toBeVisible();
  expect(screen.queryByText(/Không tìm thấy vùng thông tin/)).toBeNull();
});

it('uses cautious recognition wording for a missing required field and copies the API example', async () => {
  const copy = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copy } });
  render(<TemplateChecklistView value={fixture('TC-03')} />);
  expect(screen.getByText(/BHOME chưa nhận diện được thông tin Số phòng/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Sao chép ví dụ' }));
  await screen.findByRole('status');
  expect(copy).toHaveBeenCalledWith(
    fixture('TC-03').fields.find((f) => f.fieldId === 'Room.Number')!.guidance.example,
  );
});

it('preserves a second issue with the same name and reason at another location', () => {
  const data = fixture('TC-26');
  const issue = data.documentIssues[0];
  data.documentIssues.push({ ...issue }, { ...issue, location: 'Bảng 4 · ô 2' });
  const result = validationResultModel(data);
  expect(result.errors).toHaveLength(2);
  expect(result.errors.map((e) => e.location)).toContain('Bảng 4 · ô 2');
});

it.each(['Main', 'Holding'] as const)(
  'loads supported fields from API metadata for %s without changing missing data policy',
  (kind) => {
    const data = standard(kind);
    render(
      <SupportedTemplateInformation
        open
        kind={kind}
        standard={data}
        loading={false}
        error=""
        onRetry={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText('Thông tin bắt buộc')).toBeVisible();
    expect(screen.getByText('Thông tin có thể bổ sung')).toBeVisible();
    expect(screen.getByText('Nội dung tự soạn')).toBeVisible();
    expect(screen.getAllByRole('button', { name: /^Sao chép ví dụ / })).toHaveLength(
      data.fields.filter((f) => !!f.example).length,
    );
    expect(screen.queryByText('Tenant.IdentityIssuePlace')).toBeNull();
    if (kind === 'Holding') expect(screen.queryByText('Nơi cấp CCCD người thuê')).toBeNull();
    expect(screen.getAllByText(/Cần dữ liệu hợp đồng khi sử dụng/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Được phép thiếu dữ liệu theo chính sách/).length).toBeGreaterThan(
      0,
    );
  },
);

it('provides loading, retry, empty and stale-kind protection for guidance', () => {
  const retry = vi.fn();
  const props = { open: true, kind: 'Main' as const, onRetry: retry, onClose: vi.fn() };
  const view = render(<SupportedTemplateInformation {...props} loading error="" />);
  expect(screen.getByRole('progressbar')).toBeVisible();
  view.rerender(
    <SupportedTemplateInformation {...props} loading={false} error="Không tải được hướng dẫn." />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
  expect(retry).toHaveBeenCalledOnce();
  view.rerender(
    <SupportedTemplateInformation
      {...props}
      standard={standard('Holding')}
      loading={false}
      error=""
    />,
  );
  expect(screen.getByText(/Chưa có danh sách/)).toBeVisible();
  expect(screen.queryByText('Tiền giữ chỗ')).toBeNull();
});

it('does not claim unsupported arbitrary TC-21 text has been detected', () => {
  const data = fixture('TC-21');
  expect(validationResultModel(data).errors).toHaveLength(0);
  render(<TemplateChecklistView value={data} />);
  expect(screen.queryByText(/Thông tin tự do XYZ/)).toBeNull();
});

it.each([
  'placeholder_data_required',
  'document_data_conflict',
  'placeholder_data_would_be_omitted',
  'placeholder_semantic_mismatch',
  'recognition_data_unavailable',
])('translates runtime %s with no invented amounts or routes', (code) => {
  expect(templateOperationMessage({ code: `contract_template_${code}` }, 'runtime')).toBeTruthy();
  expect(templateOperationMessage({ problem: { code } }, 'runtime')).not.toMatch(
    /9\.900\.000|3\.000\.000|\/configuration\//,
  );
});

it('uses the existing error presentation for semantic mismatches and preserves the source location', () => {
  const data = fixture('TC-21');
  data.canPreview = false;
  data.canConfirm = false;
  data.documentIssues = [
    {
      state: 'SemanticMismatch',
      name: 'Ngày cấp CCCD người thuê',
      group: 'Cần kiểm tra',
      location: 'Nội dung hợp đồng · đoạn văn 2',
      blocking: true,
      severity: 'Error',
      explanation: 'Mẫu đang sử dụng số CCCD tại vị trí yêu cầu ngày cấp.',
      correction: {
        type: 'SemanticMismatch',
        reason: 'Thông tin không phù hợp',
        instruction: 'Chỉnh vùng điền đúng với nhãn rồi tải thành phiên bản mới.',
        stage: 'Upload',
        example: null,
      },
    },
  ];
  const issue = validationResultModel(data).errors[0];
  expect(issue.category).toBe('Thông tin không phù hợp');
  expect(issue.name).toBe('Ngày cấp CCCD người thuê');
  expect(issue.location).toContain('đoạn văn 2');
  expect(issue.reason).not.toContain('{{');
  render(<TemplateChecklistView value={data} />);
  expect(screen.getByText(/Ngày cấp CCCD người thuê — Thông tin không phù hợp/)).toBeVisible();
});

it('distinguishes a static preview problem from a runtime conflict and refuses to guess unknown codes', () => {
  expect(templateOperationMessage({ code: 'document_data_conflict' }, 'preview')).toContain(
    'chưa thể được kiểm tra an toàn',
  );
  expect(templateOperationMessage({ code: 'document_data_conflict' }, 'runtime')).toContain(
    'không phù hợp với dữ liệu',
  );
  expect(
    templateOperationMessage({ code: 'unknown', message: 'document_data_conflict' }, 'runtime'),
  ).toBeUndefined();
});
