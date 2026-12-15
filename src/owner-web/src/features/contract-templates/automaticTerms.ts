import type { Field } from './templateApi';

export const tokenPattern = /\{\{\s*([^{}]+?)\s*\}\}/g;
// Examples affect presentation only. Eligibility always comes from the server catalog.
export function illustrativeValue(field: Field) {
  const part = field.key.split('.').at(-1);
  if (part === 'Day') return '15';
  if (part === 'Month') return '12';
  if (part === 'Year') return field.key.includes('EndDate') ? '2027' : '2026';
  if (field.key.includes('Date'))
    return field.key.includes('EndDate') ? '15/12/2027' : '15/12/2026';
  if (field.key.includes('MonthlyRent')) return '3.000.000 đồng';
  if (field.key.includes('Deposit')) return '600.000 đồng';
  return 'Thông tin minh họa';
}
export function readTerms(node: Node): string {
  if (node instanceof HTMLElement && node.dataset.token) return node.dataset.token;
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
  if (node.nodeName === 'BR') return '\n';
  return Array.from(node.childNodes)
    .map(
      (child, index) =>
        (index > 0 && ['DIV', 'P'].includes(child.nodeName) ? '\n' : '') + readTerms(child),
    )
    .join('');
}
export function paintTerms(root: HTMLElement, value: string, fields: Field[]) {
  const nodes: Node[] = [];
  let offset = 0;
  for (const match of value.matchAll(tokenPattern)) {
    nodes.push(document.createTextNode(value.slice(offset, match.index)));
    const field = fields.find((f) => f.key === match[1]);
    if (field) {
      const chip = document.createElement('span');
      chip.setAttribute('contenteditable', 'false');
      chip.dataset.token = match[0];
      chip.className = 'terms-information-chip';
      chip.textContent = field.meaning;
      chip.title = `${field.meaning} · Dữ liệu minh họa: ${illustrativeValue(field)}`;
      nodes.push(chip);
    } else nodes.push(document.createTextNode(match[0]));
    offset = match.index! + match[0].length;
  }
  nodes.push(document.createTextNode(value.slice(offset)));
  root.replaceChildren(...nodes);
}
