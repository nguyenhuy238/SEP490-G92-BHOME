import { describe, expect, it, vi } from 'vitest';
import { templateApi } from './templateApi';
import type { createApiClient } from '../../../../../packages/client-core/src/api';
describe('contract template API boundary', () => {
  it('deletes the selected version without deleting a library or resetting assignments', async () => {
    const { call, api } = setup();
    await api.remove('version');
    expect(call).toHaveBeenCalledWith('/api/v1/contract-templates/versions/version', {
      method: 'DELETE',
      body: undefined,
    });
  });
  function setup() {
    const call = vi.fn().mockResolvedValue({});
    return { call, api: templateApi(call as ReturnType<typeof createApiClient>) };
  }
  it('sends the reviewed hashes and explicit consent without changing deployment flags', async () => {
    const { call, api } = setup();
    await api.confirm('version', { templateHash: 'template', previewHash: 'preview' });
    expect(call).toHaveBeenCalledWith('/api/v1/contract-templates/versions/version/confirm', {
      method: 'POST',
      body: JSON.stringify({
        templateHash: 'template',
        previewHash: 'preview',
        humanReviewed: true,
        termsAccepted: true,
        warningsAccepted: false,
      }),
    });
  });
  it('creates immutable versions with multipart instead of overwriting', async () => {
    const { call, api } = setup();
    await api.upload('Holding', 'Mẫu', new File(['docx'], 'test.docx'), 'library');
    expect(call.mock.calls[0][0]).toBe('/api/v1/contract-templates/library/versions');
    expect(call.mock.calls[0][1].body).toBeInstanceOf(FormData);
  });
  it('uses revision for both assignment and reset', async () => {
    const { call, api } = setup();
    await api.assign('location', 'Main', 'version', 3);
    await api.assign('location', 'Holding', 'default', 4);
    expect(JSON.parse(call.mock.calls[0][1].body)).toEqual({
      templateVersionId: 'version',
      expectedRevision: 3,
    });
    expect(call.mock.calls[1][0]).toContain('Holding?expectedRevision=4');
    expect(call.mock.calls[1][1].method).toBe('DELETE');
  });
});
