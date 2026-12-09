import { createApiClient } from '../../../../../packages/client-core/src/api';
export type Kind = 'Main' | 'Holding';
export interface Issue {
  code: string;
  message: string;
  placeholder?: string;
  severity?: 'Error' | 'Warning' | 'Information';
  blocking?: boolean;
}
export interface Version {
  originalFileName?: string;
  id: string;
  templateId: string;
  versionNumber: number;
  status: string;
  sha256: string;
  previewHash: string | null;
  createdAt: string;
  validation: Issue[];
}
export interface Correction {
  type: string;
  reason: string;
  instruction: string;
  example: string | null;
  stage: string;
}
export interface ChecklistField {
  fieldId: string;
  name: string;
  group: string;
  state: string;
  required: boolean;
  detected: boolean;
  templateValidated: boolean;
  dataRequiredWhenReferenced: boolean;
  displayWhenNonempty: boolean;
  issues: RecognitionItem[];
  guidance: Correction;
}
export interface Checklist {
  fileName: string;
  contractType: Kind;
  status: string;
  canPreview: boolean;
  canConfirm: boolean;
  requiredPassed: number;
  requiredTotal: number;
  errorCount: number;
  warningCount: number;
  fields: ChecklistField[];
  documentIssues: RecognitionItem[];
}
export interface Standard {
  contractType: Kind;
  introduction: string;
  fields: {
    name: string;
    group: string;
    requiredInDocument: boolean;
    requiredWhenReferenced: boolean;
    displayWhenNonempty: boolean;
    example: string;
    unsupportedExample: string;
    instruction: string;
  }[];
}
export interface Library {
  id: string;
  name: string;
  versions: Version[];
}
export interface Assignment {
  templateVersionId: string;
  isDefault: boolean;
  revision: number;
}
export interface Field {
  key: string;
  meaning: string;
  requiredInTemplate: boolean;
  classification?: 'Required' | 'Conditional' | 'Optional' | 'Internal';
  group?: string;
  example?: string;
  covers?: string[];
  requiredCondition?: string;
  usableInConfiguration?: boolean;
}
export interface RecognitionItem {
  correction?: Correction | null;
  state: string;
  name: string;
  group: string;
  location: string;
  explanation: string;
  blocking: boolean;
  severity?: 'Error' | 'Warning' | 'Passed' | 'Information';
  originalText?: string | null;
  resolution?: string | null;
}
export const hasBlockingIssues = (version: Version) =>
  version.validation.some((issue) => issue.severity === 'Error' || issue.blocking !== false);
export interface Preview {
  templateHash: string;
  previewHash: string;
}
export function templateApi(request: ReturnType<typeof createApiClient>) {
  const root = '/api/v1/contract-templates';
  const json = <T>(path: string, method: string, value?: unknown) =>
    request<T>(root + path, {
      method,
      body: value === undefined ? undefined : JSON.stringify(value),
    });
  return {
    list: (type: Kind) => request<Library[]>(root + '?type=' + type),
    catalog: (type: Kind) => request<Field[]>(root + '/catalog/' + type),
    recognition: (id: string) => request<RecognitionItem[]>(`${root}/versions/${id}/recognition`),
    checklist: (id: string) => request<Checklist>(`${root}/versions/${id}/checklist`),
    standard: (kind: Kind) => request<Standard>(`${root}/standards/${kind}`),
    flags: () =>
      request<{ mainEnabled: boolean; holdingEnabled: boolean }>(root + '/runtime-status'),
    upload: (type: Kind, name: string, file: File, id?: string) => {
      const body = new FormData();
      body.append('name', name);
      body.append('file', file);
      return request<Library | Version>(root + (id ? `/${id}/versions` : `/${type}`), {
        method: 'POST',
        body,
      });
    },
    file: (path: string) => request<Blob>(root + path, {}, 'blob'),
    preview: (id: string) =>
      request<Preview>(`${root}/versions/${id}/preview`, {
        method: 'POST',
        signal: AbortSignal.timeout(120000),
      }),
    confirm: (id: string, hashes: Preview, warningsAccepted = false) =>
      json<Version>(`/versions/${id}/confirm`, 'POST', {
        ...hashes,
        humanReviewed: true,
        termsAccepted: true,
        warningsAccepted,
      }),
    archive: (id: string) => json<Version>(`/versions/${id}/archive`, 'POST'),
    remove: (id: string) => json<void>(`/versions/${id}`, 'DELETE'),
    assignment: (location: string, type: Kind) =>
      request<Assignment>(`${root}/locations/${location}/${type}`),
    assign: (location: string, type: Kind, version: string, revision: number) =>
      version === 'default'
        ? json<Assignment>(`/locations/${location}/${type}?expectedRevision=${revision}`, 'DELETE')
        : json<Assignment>(`/locations/${location}/${type}`, 'PUT', {
            templateVersionId: version,
            expectedRevision: revision,
          }),
  };
}
