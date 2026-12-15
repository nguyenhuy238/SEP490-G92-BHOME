import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TemplateChecklistView } from './TemplateChecklistView';
import type { Checklist } from './templateApi';

export const checklist: Checklist = {
  fileName: 'hop-dong.docx',
  contractType: 'Main',
  status: 'Draft',
  canPreview: false,
  canConfirm: false,
  requiredPassed: 21,
  requiredTotal: 24,
  errorCount: 3,
  warningCount: 0,
  documentIssues: [],
  fields: [
    {
      fieldId: 'Contract.PaymentTerms',
      name: 'Điều kiện thanh toán',
      group: 'Tài chính',
      state: 'MissingRequired',
      required: true,
      detected: false,
      templateValidated: false,
      dataRequiredWhenReferenced: true,
      displayWhenNonempty: false,
      issues: [
        {
          name: 'Điều kiện thanh toán',
          group: 'Tài chính',
          state: 'RequiredMissing',
          location: '',
          explanation: 'Thiếu mục thanh toán',
          blocking: true,
        },
      ],
      guidance: {
        type: 'MissingRequired',
        reason: 'Không tìm thấy mục điều kiện thanh toán.',
        instruction: 'Thêm dòng có nhãn và dấu chấm.',
        example: 'Điều kiện thanh toán: ................................',
        stage: 'Upload',
      },
    },
  ],
};
describe('TemplateChecklistView', () => {
  it('uses server counts, displays a correction example and never invents a missing-field quote', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    render(<TemplateChecklistView value={checklist} />);
    expect(screen.getByText(/21\/24 thông tin bắt buộc đã đạt/)).toBeInTheDocument();
    expect(screen.getByText('Mẫu hợp đồng cần chỉnh sửa.')).toBeInTheDocument();
    expect(screen.queryByText(/Contract.PaymentTerms|word\/|Đoạn văn/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sao chép ví dụ' }));
    expect(writeText).toHaveBeenCalledWith(
      'Điều kiện thanh toán: ................................',
    );
    expect(await screen.findByRole('status')).toHaveTextContent('Đã sao chép');
  });
  it('renders informational issues without making them warnings or blocking preview', () => {
    render(
      <TemplateChecklistView
        value={{
          ...checklist,
          canPreview: true,
          canConfirm: true,
          status: 'Validated',
          errorCount: 0,
          warningCount: 1,
          fields: [],
          documentIssues: [
            {
              state: 'CompositeCoverage',
              name: 'Thông tin phòng',
              group: 'Phòng thuê',
              location: '',
              explanation: 'Đã được thể hiện bằng biến tổng hợp.',
              blocking: false,
              severity: 'Information',
            },
            {
              state: 'Ambiguous',
              name: 'Số tiền cố định',
              group: 'Tài chính',
              location: '',
              explanation: 'Cần đối chiếu khi tạo hợp đồng.',
              blocking: false,
              severity: 'Warning',
            },
          ],
        }}
      />,
    );
    expect(screen.getByText('Mẫu hợp đồng đã vượt qua kiểm tra.')).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Thông tin cần sửa' })).toBeNull();
    expect(screen.getByText('Cảnh báo (1)')).toBeVisible();
    expect(screen.getByRole('region', { name: 'Cảnh báo' })).toHaveTextContent('Số tiền cố định');
    const details = screen.getByText('Xem chi tiết kiểm tra').closest('details')!;
    expect(details).not.toHaveAttribute('open');
    fireEvent.click(screen.getByText('Xem chi tiết kiểm tra'));
    expect(screen.getByRole('note', { name: 'Thông tin Thông tin phòng' })).toHaveTextContent(
      'Đã được thể hiện bằng biến tổng hợp.',
    );
  });
});
