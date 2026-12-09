import type { Checklist, ChecklistField, RecognitionItem } from './templateApi';

export const messageKey = (text: string) =>
  text
    .normalize('NFC')
    .toLocaleLowerCase('vi-VN')
    .replace(/[\s.,;:!?…]+/gu, ' ')
    .trim();
export function distinctMessages(messages: (string | null | undefined)[]) {
  const seen = new Set<string>();
  return messages.filter((text): text is string => {
    if (!text?.trim() || seen.has(messageKey(text))) return false;
    seen.add(messageKey(text));
    return true;
  });
}
export interface ResultProblem {
  category: string;
  key: string;
  fieldId?: string;
  name: string;
  group: string;
  location: string;
  blocking: boolean;
  reason: string;
  instructions: string[];
  originalText?: string | null;
  example?: string | null;
}
// RecognitionItem has no error code: compare the complete available identity,
// not just the translated display name. Never derive server counts from this list.
const issueKey = (issue: RecognitionItem) =>
  JSON.stringify([
    issue.group,
    issue.name,
    issue.location,
    issue.state,
    issue.blocking,
    issue.severity,
    messageKey(issue.explanation),
    messageKey(issue.resolution ?? ''),
    issue.originalText ?? '',
    issue.correction,
  ]);
export function validationResultModel(value: Checklist) {
  const problems: ResultProblem[] = [];
  const seen = new Set<string>();
  function add(issue: RecognitionItem, field?: ChecklistField) {
    if (!issue.blocking && issue.severity !== 'Warning') return;
    const key = JSON.stringify([field?.fieldId ?? 'document', issueKey(issue)]);
    if (seen.has(key)) return;
    seen.add(key);
    const correction = issue.correction ?? field?.guidance;
    const type = correction?.type ?? issue.state;
    const unsupported = type === 'UnsupportedSource' || type === 'DataUnavailable';
    const missing =
      type === 'MissingRequired' || type === 'RequiredMissing' || issue.state === 'MissingRequired';
    const reason = missing
      ? `BHOME chưa nhận diện được thông tin ${field?.name ?? issue.name} đáp ứng yêu cầu của mẫu.`
      : issue.explanation.trim() || correction?.reason || '';
    const instructions = unsupported
      ? [
          'Nếu không áp dụng thông tin này, bạn có thể bỏ mục khỏi mẫu. Nếu thông tin này cần thiết, hãy sử dụng mẫu hoặc phương án lập hợp đồng phù hợp khác. Không đổi sang thông tin khác để vượt kiểm tra.',
        ]
      : distinctMessages([issue.resolution, correction?.instruction, field?.guidance.instruction]);
    problems.push({
      category: unsupported
        ? 'Chưa hỗ trợ'
        : missing
          ? 'Cần chỉnh sửa'
          : type === 'SemanticMismatch'
            ? 'Thông tin không phù hợp'
            : type === 'FixedDataConflict'
              ? 'Nội dung cố định cần kiểm tra'
              : type === 'RequiredData'
                ? 'Thiếu dữ liệu hợp đồng'
                : issue.blocking
                  ? 'Cần kiểm tra'
                  : 'Lưu ý',
      key,
      fieldId: field?.fieldId,
      name: field?.name ?? issue.name,
      group: field?.group ?? issue.group,
      location: issue.location,
      blocking: issue.blocking,
      reason,
      originalText: issue.originalText,
      example: unsupported ? null : (correction?.example ?? field?.guidance.example),
      instructions: instructions.filter((text) => messageKey(text) !== messageKey(reason)),
    });
  }
  for (const field of value.fields) {
    for (const issue of field.issues) add(issue, field);
    if (
      field.state === 'Warning' &&
      !field.issues.some((i) => i.blocking || i.severity === 'Warning')
    )
      add(
        {
          name: field.name,
          group: field.group,
          state: field.state,
          location: '',
          blocking: false,
          severity: 'Warning',
          explanation: field.guidance.reason,
        },
        field,
      );
  }
  for (const issue of value.documentIssues) {
    const owners = value.fields.filter((f) =>
      f.issues.some((i) => issueKey(i) === issueKey(issue)),
    );
    if (owners.length === 1) continue;
    add(issue);
  }
  const errors = problems.filter((p) => p.blocking);
  const warnings = problems.filter((p) => !p.blocking);
  const fieldState = (field: ChecklistField) => {
    if (errors.some((p) => p.fieldId === field.fieldId)) return 'error';
    if (warnings.some((p) => p.fieldId === field.fieldId)) return 'warning';
    if (field.state === 'PolicyExempt') return 'exempt';
    if (field.state === 'OptionalMissing') return 'optional';
    if (field.templateValidated) return 'passed';
    return 'other';
  };
  const groups = [...new Set(value.fields.map((f) => f.group))].map((name) => {
    const fields = value.fields.filter((f) => f.group === name);
    return {
      name,
      fields,
      required: fields.filter((f) => f.required).length,
      passed: fields.filter((f) => f.required && f.templateValidated).length,
    };
  });
  return { errors, warnings, groups, fieldState };
}
