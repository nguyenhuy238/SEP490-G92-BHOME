import { describe, expect, it } from 'vitest';
import {
  diagnosticStatus,
  diagnosticEndpoint,
  diagnosticWarning,
  ocrProfiles,
} from '../../../src/mobile/src/lib/ocrDiagnostics';
import type { Proposal } from '../../../src/mobile/src/lib/api';

const blank: Proposal = {
  proposedFields: {},
  warnings: [],
  missingFields: [],
  confidence: {},
  isFallback: false,
  requiresConfirmation: true,
};
describe('OCR diagnostic results', () => {
  it('accepts only the two CCCD profiles', () => {
    expect(diagnosticEndpoint('identity-front')).toBe('/api/v1/ocr/diagnostics/identity-front');
    expect(diagnosticEndpoint('identity-back')).toBe('/api/v1/ocr/diagnostics/identity-back');
    expect(() => diagnosticEndpoint('electricity-digital')).toThrow();
    expect(() => diagnosticEndpoint('water-mechanical')).toThrow();
    expect(() => diagnosticEndpoint('../identity-front')).toThrow();
  });
  it('does not present HTTP success or fallback as successful recognition', () => {
    expect(diagnosticStatus(blank)).toBe('Chưa trích xuất được trường dữ liệu');
    expect(diagnosticStatus({ ...blank, isFallback: true })).toBe('OCR chưa trả được kết quả');
    expect(diagnosticStatus({ ...blank, proposedFields: { fullName: 'TEST' } })).toBe(
      'Đã nhận được dữ liệu OCR',
    );
  });
  it('keeps diagnostic codes visible and the two identity profiles distinct', () => {
    expect(diagnosticWarning('ocr_unavailable')).toContain('ocr_unavailable');
    expect(diagnosticWarning('unrecognized_warning')).toBe('unrecognized_warning');
    expect(new Set(ocrProfiles.map((p) => p.id)).size).toBe(2);
  });
  it('explains document failures in Vietnamese while preserving support codes', () => {
    for (const code of [
      'unsupported_or_unreadable_layout',
      'invalid_dateOfIssue',
      'conflicting_dateOfIssue',
    ]) {
      expect(diagnosticWarning(code)).toContain('nhập thủ công');
      expect(diagnosticWarning(code)).toContain(`(${code})`);
      expect(diagnosticWarning(code)).not.toBe(code);
    }
  });
});
