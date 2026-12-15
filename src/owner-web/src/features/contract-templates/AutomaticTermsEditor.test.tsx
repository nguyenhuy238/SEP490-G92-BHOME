import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AutomaticTermsEditor } from './AutomaticTermsEditor';
import { paintTerms, readTerms } from './automaticTerms';
import type { Field } from './templateApi';
const fields: Field[] = [
  {
    key: 'Contract.StartDate',
    meaning: 'Ngày bắt đầu thuê',
    group: 'Thời gian',
    requiredInTemplate: true,
    usableInConfiguration: true,
  },
  {
    key: 'Holding.DepositAmount',
    meaning: 'Tiền giữ chỗ',
    group: 'Thanh toán',
    requiredInTemplate: true,
    usableInConfiguration: true,
  },
];
const load = vi.fn(async () => fields);
function Editor({ initial = '' }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <AutomaticTermsEditor
        value={value}
        onChange={setValue}
        load={load}
        kind="Holding"
        disabled={false}
      />
      <output data-testid="stored">{value}</output>
    </>
  );
}
describe('automatic terms', () => {
  it('round trips repeated tokens, whitespace, unknown fields and plain text without HTML', () => {
    const root = document.createElement('div');
    const text = '<b>text</b>\n{{ Holding.DepositAmount }} {{Holding.DepositAmount}} {{Old.Field}}';
    paintTerms(root, text, fields);
    expect(root.querySelectorAll('[data-token]')).toHaveLength(2);
    expect(root.querySelector('b')).toBeNull();
    expect(readTerms(root)).toBe(text);
    root.querySelector('[data-token]')!.remove();
    expect(readTerms(root)).toBe('<b>text</b>\n {{Holding.DepositAmount}} {{Old.Field}}');
  });
  it.each([0, 3, 6])('inserts at cursor offset %s and keeps canonical storage', async (offset) => {
    render(<Editor initial="abcdef" />);
    const button = await screen.findByRole('button', { name: 'Chèn thông tin tự động' });
    await waitFor(() => expect(button).toBeEnabled());
    const editor = screen.getByRole('textbox', { name: 'Điều khoản giữ chỗ' });
    editor.focus();
    const range = document.createRange();
    range.setStart(editor.firstChild!, offset);
    range.collapse(true);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    fireEvent.mouseUp(editor);
    fireEvent.click(button);
    fireEvent.click(await screen.findByRole('button', { name: 'Chèn Tiền giữ chỗ' }));
    expect(screen.getByTestId('stored')).toHaveTextContent(
      'abcdef'.slice(0, offset) + '{{Holding.DepositAmount}}' + 'abcdef'.slice(offset),
    );
    expect(editor.querySelector('[data-token]')).toHaveAttribute('contenteditable', 'false');
    expect(screen.getAllByText(/600.000 đồng/).length).toBeGreaterThan(0);
  });
  it('searches and filters catalog groups; preserves unsupported legacy content', async () => {
    render(<Editor initial="{{Old.Field}}" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('không còn được hỗ trợ');
    fireEvent.click(screen.getByRole('button', { name: 'Chèn thông tin tự động' }));
    fireEvent.change(screen.getByLabelText('Tìm thông tin'), { target: { value: 'không có' } });
    expect(screen.getByText(/Không tìm thấy thông tin/)).toBeVisible();
    fireEvent.change(screen.getByLabelText('Tìm thông tin'), { target: { value: '' } });
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Nhóm thông tin' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Thanh toán' }));
    expect(screen.getByRole('button', { name: 'Chèn Tiền giữ chỗ' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Chèn Ngày bắt đầu thuê' })).toBeNull();
    expect(screen.getByTestId('stored')).toHaveTextContent('{{Old.Field}}');
  });
});

it('preserves existing chip tokens when reloading and reports a catalog outage without losing terms', async () => {
  const { rerender } = render(
    <AutomaticTermsEditor
      value="{{Holding.DepositAmount}}"
      onChange={vi.fn()}
      load={load}
      kind="Holding"
      disabled={false}
    />,
  );
  await waitFor(() =>
    expect(screen.getByRole('textbox').querySelector('[data-token]')).not.toBeNull(),
  );
  rerender(
    <AutomaticTermsEditor
      value={'{{Contract.StartDate}}\n{{Holding.DepositAmount}}'}
      onChange={vi.fn()}
      load={load}
      kind="Holding"
      disabled={false}
    />,
  );
  expect(readTerms(screen.getByRole('textbox'))).toBe(
    '{{Contract.StartDate}}\n{{Holding.DepositAmount}}',
  );
  rerender(
    <AutomaticTermsEditor
      value="{{Old.Field}}"
      onChange={vi.fn()}
      load={async () => {
        throw new Error('offline');
      }}
      kind="Holding"
      disabled={false}
    />,
  );
  expect(await screen.findByText(/Không tải được thông tin tự động/)).toBeVisible();
  expect(readTerms(screen.getByRole('textbox'))).toBe('{{Old.Field}}');
});
