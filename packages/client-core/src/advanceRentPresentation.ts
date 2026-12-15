import type { AdvanceRentPeriod } from './advanceRent';

export interface AdvanceRentTermsSchedule {
  kind: 'schedule';
  heading: string;
  periods: AdvanceRentPeriod[];
  mandatoryAmount: string;
  optionalAmount: string;
  totalAmount: string;
}

export type AdvanceRentTermsBlock = { kind: 'text'; text: string } | AdvanceRentTermsSchedule;

// Read only the exact schedule emitted by AdvanceRentPlan.Terms. Unknown or
// incomplete clauses stay verbatim; never reconstruct signed terms from live data.
export function splitAdvanceRentTerms(terms: string): AdvanceRentTermsBlock[] {
  const pattern =
    /Thanh toán tiền thuê (\d+) kỳ: ((?:\d{2}\/\d{2}\/\d{4}–\d{2}\/\d{2}\/\d{4}: \d+ VNĐ)(?:; \d{2}\/\d{2}\/\d{4}–\d{2}\/\d{2}\/\d{4}: \d+ VNĐ)*)\. Khoản bắt buộc: (\d+) VNĐ; trả trước tự nguyện bổ sung: (\d+) VNĐ; tổng: (\d+) VNĐ\./g;
  const blocks: AdvanceRentTermsBlock[] = [];
  let cursor = 0;
  for (const match of terms.matchAll(pattern)) {
    const periods = match[2].split('; ').map((line) => {
      const [dates, amount] = line.split(': ');
      const [start, end] = dates.split('–');
      const iso = (date: string) => date.split('/').reverse().join('-');
      return {
        startDate: iso(start),
        endDate: iso(end),
        amount: amount.slice(0, -4),
        status: 'REGISTERED',
      };
    });
    if (periods.length !== Number(match[1])) continue;
    if (match.index > cursor) blocks.push({ kind: 'text', text: terms.slice(cursor, match.index) });
    blocks.push({
      kind: 'schedule',
      heading: `Thanh toán tiền thuê ${match[1]} kỳ`,
      periods,
      mandatoryAmount: match[3],
      optionalAmount: match[4],
      totalAmount: match[5],
    });
    cursor = match.index + match[0].length;
  }
  if (cursor < terms.length) blocks.push({ kind: 'text', text: terms.slice(cursor) });
  return blocks;
}

export function showAdvanceRentStatus(status: string): boolean {
  return !!status && status.toUpperCase() !== 'REGISTERED';
}
