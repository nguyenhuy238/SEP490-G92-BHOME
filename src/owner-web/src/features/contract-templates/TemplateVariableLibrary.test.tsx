import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRef, useState } from 'react';
import { expect, it, vi } from 'vitest';
import { ConfiguredTermsVariablePicker } from './ConfiguredTermsVariablePicker';
import { TemplateVariableLibrary } from './TemplateVariableLibrary';
import type { Field } from './templateApi';

it('loads the selected kind, searches real catalog fields and copies their canonical token', async () => {
  const fields: Field[] = [
    {
      key: 'Owner.Information',
      meaning: 'Thông tin bên cho thuê',
      requiredInTemplate: false,
      classification: 'Required',
      covers: ['Owner.FullName'],
      example: '{{Owner.Information}}',
    },
    {
      key: 'Owner.Phone',
      meaning: 'Điện thoại',
      requiredInTemplate: false,
      classification: 'Optional',
    },
  ];
  const load = vi.fn().mockResolvedValue(fields);
  const writeText = vi.fn().mockResolvedValue(undefined);
  const descriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  try {
    render(<TemplateVariableLibrary kind="Holding" load={load} />);
    fireEvent.click(screen.getByRole('button', { name: 'Thư viện biến dữ liệu' }));
    await screen.findByText('Thông tin bên cho thuê');
    expect(load).toHaveBeenCalledWith('Holding');
    expect(screen.getByText('Thiết yếu')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Tìm biến'), { target: { value: 'Owner.Information' } });
    expect(screen.queryByText('Điện thoại')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Sao chép' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('{{Owner.Information}}'));
  } finally {
    if (descriptor) Object.defineProperty(navigator, 'clipboard', descriptor);
    else Reflect.deleteProperty(navigator, 'clipboard');
  }
});

const rentField: Field = {
  key: 'Contract.MonthlyRent',
  meaning: 'Tiền thuê',
  requiredInTemplate: true,
  classification: 'Required',
  usableInConfiguration: true,
};

it('preserves the selected clause text when retrying a catalog request and inserts at that selection', async () => {
  const load = vi
    .fn()
    .mockRejectedValueOnce(new Error('Unavailable'))
    .mockResolvedValueOnce([
      rentField,
      { key: 'Owner.Phone', meaning: 'Điện thoại riêng', requiredInTemplate: false },
      {
        key: 'Document.DraftNotice',
        meaning: 'Dữ liệu nội bộ',
        classification: 'Internal',
        requiredInTemplate: false,
        usableInConfiguration: true,
      },
    ]);
  function Harness() {
    const [value, setValue] = useState('Giá: cũ đồng');
    const input = useRef<HTMLTextAreaElement>(null);
    return (
      <>
        <textarea
          ref={input}
          aria-label="Điều khoản"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <ConfiguredTermsVariablePicker
          kind="Main"
          load={load}
          input={input}
          value={value}
          onChange={setValue}
          disabled={false}
        />
      </>
    );
  }
  render(<Harness />);
  const input = screen.getByRole('textbox', { name: 'Điều khoản' }) as HTMLTextAreaElement;
  input.focus();
  input.setSelectionRange(5, 7);
  fireEvent.click(screen.getByRole('button', { name: 'Chèn biến điều khoản' }));
  await screen.findByRole('alert');
  fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
  await screen.findByText('Tiền thuê');
  expect(load.mock.calls).toEqual([['Main'], ['Main']]);
  expect(screen.queryByText('Điện thoại riêng')).toBeNull();
  expect(screen.queryByText('Dữ liệu nội bộ')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Chèn' }));
  expect(input.value).toBe('Giá: {{Contract.MonthlyRent}} đồng');
  await waitFor(() => expect(input.selectionStart).toBe(5 + '{{Contract.MonthlyRent}}'.length));
});

it('does not replace a reopened catalog with an older response and hides internal fields', async () => {
  let resolveOld!: (fields: Field[]) => void;
  const old = new Promise<Field[]>((resolve) => {
    resolveOld = resolve;
  });
  const load = vi
    .fn()
    .mockReturnValueOnce(old)
    .mockResolvedValueOnce([
      rentField,
      {
        key: 'Document.DraftNotice',
        meaning: 'Dữ liệu nội bộ',
        requiredInTemplate: false,
        classification: 'Internal',
      },
    ]);
  const { rerender } = render(<TemplateVariableLibrary kind="Holding" load={load} />);
  fireEvent.click(screen.getByRole('button', { name: 'Thư viện biến dữ liệu' }));
  fireEvent.click(screen.getByRole('button', { name: 'Đóng' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  rerender(<TemplateVariableLibrary kind="Main" load={load} />);
  fireEvent.click(screen.getByRole('button', { name: 'Thư viện biến dữ liệu' }));
  await screen.findByText('Tiền thuê');
  await act(async () =>
    resolveOld([{ ...rentField, key: 'Holding.DepositAmount', meaning: 'Tiền giữ chỗ cũ' }]),
  );
  expect(screen.getByText('Tiền thuê')).toBeVisible();
  expect(screen.queryByText('Tiền giữ chỗ cũ')).toBeNull();
  expect(screen.queryByText('Dữ liệu nội bộ')).toBeNull();
});
