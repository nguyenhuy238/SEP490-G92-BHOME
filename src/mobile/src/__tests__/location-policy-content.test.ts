import { expect, it } from 'vitest';
import { parseLocationPolicyContent } from '../features/workspace/locationPolicyContent';

it('splits the Owner template into headings and individually marked clauses without renumbering', () => {
  expect(
    parseLocationPolicyContent(
      'An toàn điện, nước\r\n1. Dùng điện đúng hướng dẫn.\r\n3. Không cản lối thoát.\r\n\r\nBàn giao và trả phòng\r\n1) Thông báo trước.\r\n- Kiểm tra tài sản.\r\n• Bàn giao chìa khóa.',
    ),
  ).toEqual([
    {
      heading: 'An toàn điện, nước',
      blocks: [
        { kind: 'item', marker: '1.', text: 'Dùng điện đúng hướng dẫn.' },
        { kind: 'item', marker: '3.', text: 'Không cản lối thoát.' },
      ],
    },
    {
      heading: 'Bàn giao và trả phòng',
      blocks: [
        { kind: 'item', marker: '1)', text: 'Thông báo trước.' },
        { kind: 'item', marker: '-', text: 'Kiểm tra tài sản.' },
        { kind: 'item', marker: '•', text: 'Bàn giao chìa khóa.' },
      ],
    },
  ]);
});

it('preserves unstructured text as paragraphs without inventing a heading', () => {
  expect(
    parseLocationPolicyContent(
      'Giữ vệ sinh chung.\nTôn trọng người ở khác.\n\nKhông gây tiếng ồn sau 22 giờ.',
    ),
  ).toEqual([
    { blocks: [{ kind: 'paragraph', text: 'Giữ vệ sinh chung.\nTôn trọng người ở khác.' }] },
    { blocks: [{ kind: 'paragraph', text: 'Không gây tiếng ồn sau 22 giờ.' }] },
  ]);
});

it('keeps multiline clauses together and handles blank lines within a section', () => {
  expect(
    parseLocationPolicyContent(
      'An toàn:\n\n1. Sử dụng đúng thiết bị\nđược hướng dẫn.\n\n2. Báo người quản lý.\n\nLưu ý bổ sung.',
    ),
  ).toEqual([
    {
      heading: 'An toàn:',
      blocks: [
        { kind: 'item', marker: '1.', text: 'Sử dụng đúng thiết bị\nđược hướng dẫn.' },
        { kind: 'item', marker: '2.', text: 'Báo người quản lý.' },
        { kind: 'paragraph', text: 'Lưu ý bổ sung.' },
      ],
    },
  ]);
});

it('preserves every non-whitespace character in mixed text, including long and unusual lines', () => {
  const content =
    'Mở đầu.\n\n## Tiêu đề\n- Điều một\nTiếp tục điều một\n\n12. Điều mười hai\n\nLưu ý: giữ nguyên 22.00 giờ.\n' +
    'Nội dung dài '.repeat(500);
  const reconstructed = parseLocationPolicyContent(content)
    .flatMap((section) => [
      section.heading ?? '',
      ...section.blocks.map((block) =>
        block.kind === 'item' ? `${block.marker} ${block.text}` : block.text,
      ),
    ])
    .join('\n');
  expect(reconstructed.replace(/\s/gu, '')).toBe(content.replace(/\s/gu, ''));
  expect(parseLocationPolicyContent(' \r\n\t ')).toEqual([]);
});
