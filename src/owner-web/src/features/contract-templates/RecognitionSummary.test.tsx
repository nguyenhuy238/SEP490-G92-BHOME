import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RecognitionSummary } from './RecognitionSummary';

describe('RecognitionSummary', () => {
  it('shows one optional-area warning with its quote and next action', () => {
    const warning = {
      state: 'DataUnavailable',
      name: 'Diện tích phòng',
      group: 'Cảnh báo',
      location: 'Điều 1 · Bảng 3, hàng 4, cột 1',
      explanation: 'Diện tích chưa có trong dữ liệu đã chốt.',
      blocking: false,
      severity: 'Warning' as const,
      originalText: 'Diện tích (m²)',
      resolution: 'Có thể xác nhận mẫu; bản xuất ghi Chưa cung cấp.',
    };
    render(<RecognitionSummary items={[warning, warning]} />);
    expect(screen.getByText('Cảnh báo (1)')).toBeInTheDocument();
    expect(screen.getByText('Diện tích phòng · Cảnh báo')).toBeInTheDocument();
    expect(screen.getByText('“Diện tích (m²)”')).toBeInTheDocument();
    expect(screen.getByText(/Có thể xác nhận mẫu/)).toBeInTheDocument();
    expect(screen.queryByText(/Thông tin cần kiểm tra/)).not.toBeInTheDocument();
  });
  it('groups results using Vietnamese explanations and keeps the actual missing-room reason', () => {
    render(
      <RecognitionSummary
        items={[
          {
            state: 'Detected',
            name: 'Tên chủ nhà',
            group: 'Chủ nhà',
            location: 'Đoạn 4',
            explanation: 'Nhãn + ngữ cảnh',
            blocking: false,
          },
          {
            state: 'StaticContent',
            name: 'Điều khoản và trách nhiệm',
            group: 'Nội dung cố định',
            location: 'Nội dung hợp đồng',
            explanation: 'Giữ nguyên',
            blocking: false,
          },
          {
            state: 'OptionalMissing',
            name: 'Mã hợp đồng',
            group: 'Không bắt buộc',
            location: '',
            explanation: 'Không cần vùng hiển thị',
            blocking: false,
          },
          {
            state: 'RequiredMissing',
            name: 'Số phòng',
            group: 'Cần kiểm tra',
            location: 'Nội dung hợp đồng',
            explanation: 'Địa chỉ chung chưa xác định duy nhất phòng thuê.',
            blocking: true,
          },
        ]}
      />,
    );
    expect(screen.getByText('Thông tin cần kiểm tra (1)')).toBeInTheDocument();
    expect(screen.getByText(/Địa chỉ chung chưa xác định duy nhất/)).toBeInTheDocument();
    expect(screen.getByText('Thông tin đã nhận diện (1)')).toBeInTheDocument();
    expect(screen.getByText('Nội dung cố định được giữ nguyên (1)')).toBeInTheDocument();
    expect(screen.queryByText(/placeholder|Room.Number|database/)).not.toBeInTheDocument();
  });
  it('keeps explicit informational coverage separate from warnings and errors', () => {
    render(
      <RecognitionSummary
        items={[
          {
            state: 'CompositeCoverage',
            name: 'Số phòng',
            group: 'Thông tin đã nhận diện',
            location: '',
            explanation: 'Đã được thể hiện bằng biến tổng hợp.',
            blocking: false,
            severity: 'Information',
          },
          {
            state: 'OptionalMissing',
            name: 'Ngày sinh',
            group: 'Không bắt buộc',
            location: '',
            explanation: 'Không có vùng hiển thị.',
            blocking: false,
            severity: 'Information',
          },
        ]}
      />,
    );
    expect(screen.getByText('Thông tin đã nhận diện (1)')).toBeInTheDocument();
    expect(screen.getByText('Thông tin không bắt buộc (1)')).toBeInTheDocument();
    expect(screen.getByText('Đã được thể hiện bằng biến tổng hợp.')).toBeInTheDocument();
    expect(screen.queryByText(/Cảnh báo|Thông tin cần kiểm tra/)).not.toBeInTheDocument();
  });
});
