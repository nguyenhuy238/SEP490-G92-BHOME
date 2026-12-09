import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { TemplateChecklistView } from './TemplateChecklistView';
import { validationResultModel } from './validationResultModel';
import type { Checklist, ChecklistField, RecognitionItem } from './templateApi';

afterEach(cleanup);
const issue: RecognitionItem = {
  name: 'Số phòng',
  group: 'Phòng thuê',
  location: 'Đoạn 3',
  state: 'Unrecognized',
  blocking: true,
  severity: 'Error',
  explanation: 'Chưa nhận diện được số phòng.',
  resolution: 'Tách số phòng thành một dòng.',
};
const field: ChecklistField = {
  fieldId: 'Room.Number',
  name: 'Số phòng',
  group: 'Phòng thuê',
  state: 'Unrecognized',
  required: true,
  detected: false,
  templateValidated: false,
  dataRequiredWhenReferenced: true,
  displayWhenNonempty: false,
  issues: [issue],
  guidance: {
    type: 'Unrecognized',
    stage: 'Upload',
    reason: issue.explanation,
    instruction: issue.resolution!,
    example: 'Số phòng: ........................',
  },
};
const value: Checklist = {
  fileName: 'synthetic.docx',
  contractType: 'Main',
  status: 'Draft',
  canPreview: false,
  canConfirm: false,
  requiredPassed: 23,
  requiredTotal: 24,
  errorCount: 1,
  warningCount: 0,
  fields: [field],
  documentIssues: [],
};

it('keeps warnings nonblocking and retains both alternative repair instructions', () => {
  const warning = { ...issue, blocking: false, severity: 'Warning' as const };
  const data = {
    ...value,
    errorCount: 0,
    warningCount: 1,
    canPreview: true,
    fields: [
      {
        ...field,
        state: 'Warning',
        issues: [warning],
        guidance: { ...field.guidance, instruction: 'Đối chiếu bản xem trước trước khi xác nhận.' },
      },
    ],
  };
  expect(validationResultModel(data).errors).toHaveLength(0);
  expect(validationResultModel(data).warnings[0].instructions).toHaveLength(2);
  render(<TemplateChecklistView value={data} />);
  expect(screen.getByText('Mẫu hợp đồng đã vượt qua kiểm tra.')).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'Thông tin cần sửa' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Hướng dẫn bổ sung cho Số phòng' })).toBeTruthy();
});

it.each(['Main', 'Holding'] as const)(
  'shows one canonical correction and keeps server totals for %s',
  (kind) => {
    render(
      <TemplateChecklistView
        value={{
          ...value,
          contractType: kind,
          fields: [{ ...field, issues: [issue, { ...issue }] }],
          documentIssues: [{ ...issue }],
        }}
      />,
    );
    expect(screen.getAllByText(issue.explanation)).toHaveLength(1);
    expect(screen.getAllByText(/Tách số phòng thành một dòng/)).toHaveLength(1);
    expect(screen.getAllByText(/23\/24/)).toHaveLength(1);
    expect(screen.getByText('Xem chi tiết kiểm tra').closest('details')).not.toHaveAttribute(
      'open',
    );
    expect(screen.queryByRole('region', { name: 'Cảnh báo' })).toBeNull();
  },
);
it('preserves distinct reasons, locations, fields and warnings on a blocking field', () => {
  const second = { ...issue, location: 'Bảng 2', explanation: 'Có hai số phòng khác nhau.' };
  const warning = {
    ...issue,
    blocking: false,
    severity: 'Warning' as const,
    explanation: 'Cần xem lại cách trình bày.',
  };
  const data = {
    ...value,
    fields: [
      { ...field, issues: [issue, second, warning] },
      { ...field, fieldId: 'Other.Room', group: 'Nhóm khác' },
    ],
    errorCount: 3,
    warningCount: 1,
  };
  const result = validationResultModel(data);
  expect(result.errors).toHaveLength(3);
  expect(result.warnings).toHaveLength(1);
  render(<TemplateChecklistView value={data} />);
  expect(screen.getByText(second.explanation)).toBeVisible();
  expect(
    within(screen.getByRole('region', { name: 'Cảnh báo' })).getByText(warning.explanation),
  ).toBeVisible();
  expect(screen.getByText(/3 lỗi cần sửa/)).toBeTruthy();
});
it('shows dynamic group summaries with only one expanded group and links back to errors', () => {
  const passed = {
    ...field,
    fieldId: 'Rent',
    name: 'Giá thuê',
    group: 'Tài chính',
    state: 'TemplateValidated',
    templateValidated: true,
    detected: true,
    issues: [],
  };
  render(<TemplateChecklistView value={{ ...value, fields: [field, passed] }} />);
  fireEvent.click(screen.getByText('Xem chi tiết kiểm tra'));
  fireEvent.click(screen.getByRole('button', { name: /Phòng thuê/ }));
  expect(screen.getAllByText(issue.explanation)).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Đến lỗi' }));
  expect(document.activeElement).toHaveTextContent(issue.explanation);
  fireEvent.click(screen.getByRole('button', { name: /Tài chính/ }));
  expect(screen.getByRole('button', { name: /Phòng thuê/ })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  expect(screen.getByText('Giá thuê — Đạt yêu cầu')).toBeTruthy();
});
it('keeps optional/exempt fields neutral, hides zero counts and copies real examples', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  render(<TemplateChecklistView value={value} />);
  fireEvent.click(screen.getByRole('button', { name: 'Sao chép ví dụ' }));
  expect(writeText).toHaveBeenCalledWith(field.guidance.example);
  await screen.findByRole('status');
  cleanup();
  render(
    <TemplateChecklistView
      value={{
        ...value,
        errorCount: 0,
        canPreview: true,
        fields: [
          { ...field, issues: [], required: false, state: 'PolicyExempt' },
          {
            ...field,
            fieldId: 'Area',
            name: 'Diện tích',
            issues: [],
            required: false,
            state: 'OptionalMissing',
          },
        ],
      }}
    />,
  );
  expect(screen.getByText('Mẫu hợp đồng đã vượt qua kiểm tra.')).toBeTruthy();
  expect(screen.queryByText(/0 lỗi|0 cảnh báo/)).toBeNull();
  fireEvent.click(screen.getByText('Xem chi tiết kiểm tra'));
  fireEvent.click(screen.getByRole('button', { name: /Phòng thuê/ }));
  expect(screen.getByText(/Số phòng — Được miễn/)).toBeTruthy();
  expect(screen.getByText('Diện tích — Không bắt buộc')).toBeTruthy();
});
