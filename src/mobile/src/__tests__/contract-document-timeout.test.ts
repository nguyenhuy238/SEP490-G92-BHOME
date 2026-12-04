import { afterEach, expect, it, vi } from 'vitest';
import { MobileApi, MobileApiError } from '../lib/api';
const id = '10000000-0000-4000-8000-000000000001';
afterEach(() => vi.useRealTimers());
function setup(delay: number) {
  const transport = vi.fn(
    (_url: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        const timer = setTimeout(() => resolve(new Response('{}', { status: 200 })), delay);
        init?.signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
          },
          { once: true },
        );
      }),
  );
  return {
    transport,
    api: new MobileApi(
      'https://api.example.invalid',
      () => 'synthetic',
      async () => undefined,
      () => {},
      transport,
    ),
  };
}
it.each([
  [`/api/v1/contracts/main-drafts/${id}/documents`, 'POST'],
  [`/api/v1/contracts/main-drafts/${id}/signing-review`, 'POST'],
  [`/api/v1/contracts/main-drafts/${id}/documents/${id}/pages/1`, 'GET'],
])(
  'waits for a slow server conversion without aborting at 15 seconds: %s',
  async (path, method) => {
    vi.useFakeTimers();
    const { api, transport } = setup(20000);
    const result = api.request(path, { method });
    await vi.advanceTimersByTimeAsync(20000);
    await expect(result).resolves.toEqual({});
    expect(transport).toHaveBeenCalledTimes(1);
  },
);
it('still bounds conversion requests to 60 seconds and never replays a timed-out generation', async () => {
  vi.useFakeTimers();
  const { api, transport } = setup(65000);
  const result = api
    .request(`/api/v1/contracts/main-drafts/${id}/documents`, { method: 'POST' })
    .catch((e) => e);
  await vi.advanceTimersByTimeAsync(60000);
  expect(await result).toMatchObject({ code: 'request_timeout' });
  expect(transport).toHaveBeenCalledTimes(1);
});
it('allows slow authenticated handover signing without automatically resending a potentially committed signature', async () => {
  vi.useFakeTimers();
  const { api, transport } = setup(20000);
  const result = api
    .request(`/api/v1/contracts/${id}/handover/draft/tenant-sign/session`, {
      method: 'POST',
    })
    .catch((error) => error);
  await vi.advanceTimersByTimeAsync(20000);
  expect(await result).toEqual({});
  expect(transport).toHaveBeenCalledTimes(1);
});
it('allows a slow move-out tenant decision but bounds it to 60s with no replay', async () => {
  vi.useFakeTimers();
  const path = `/api/v1/contracts/${id}/move-out/receivables/proposal/tenant-feedback`;
  const fast = setup(20000);
  const response = fast.api.request(path, { method: 'POST' });
  await vi.advanceTimersByTimeAsync(20000);
  await expect(response).resolves.toEqual({});
  expect(fast.transport).toHaveBeenCalledTimes(1);
  const slow = setup(65000);
  const timed = slow.api.request(path, { method: 'POST' }).catch((error) => error);
  await vi.advanceTimersByTimeAsync(60000);
  expect(await timed).toMatchObject({ code: 'request_timeout', timeoutMilliseconds: 60000 });
  expect(slow.transport).toHaveBeenCalledTimes(1);
});
it.each([
  `/api/v1/operational-tasks/${id}/location-asset-handover/document`,
  `/api/v1/operational-tasks/${id}/location-asset-handover/document/preview`,
  `/api/v1/operational-tasks/${id}/location-asset-handover/document/pages/1`,
  `/api/v1/location-asset-handovers/archive/${id}/revisions/1/document`,
])(
  'allows slow location-asset handover PDF reads without aborting at 15 seconds: %s',
  async (path) => {
    vi.useFakeTimers();
    const { api, transport } = setup(20000);
    const responseType = path.endsWith('/preview') ? 'json' : 'bytes';
    const result = api.request(path, {}, responseType);
    await vi.advanceTimersByTimeAsync(20000);
    if (responseType === 'json') await expect(result).resolves.toEqual({});
    else await expect(result).resolves.toBeInstanceOf(Uint8Array);
    expect(transport).toHaveBeenCalledTimes(1);
  },
);
it('bounds location-asset handover PDF conversion at 60 seconds without retrying the read', async () => {
  vi.useFakeTimers();
  const { api, transport } = setup(65000);
  const result = api
    .request(
      `/api/v1/operational-tasks/${id}/location-asset-handover/document/pages/1`,
      {},
      'bytes',
    )
    .catch((error) => error);
  await vi.advanceTimersByTimeAsync(60000);
  expect(await result).toMatchObject({ code: 'request_timeout' });
  expect(transport).toHaveBeenCalledTimes(1);
});
it('keeps ordinary API requests bounded to 15 seconds', async () => {
  vi.useFakeTimers();
  const { api } = setup(20000);
  const result = api.request('/api/v1/invoices').catch((e) => e);
  await vi.advanceTimersByTimeAsync(15000);
  expect(await result).toBeInstanceOf(MobileApiError);
  expect(await result).toMatchObject({ code: 'request_timeout' });
});
it.each(['text/html', 'application/json'])(
  'rejects an unexpected document MIME %s before opening it',
  async (mime) => {
    const transport = vi.fn(
      async () =>
        new Response('%PDF-not-a-document-response', { headers: { 'Content-Type': mime } }),
    );
    const api = new MobileApi(
      'https://api.example.invalid',
      () => 'synthetic',
      async () => undefined,
      () => {},
      transport,
    );
    await expect(
      api.request(`/api/v1/contracts/main-drafts/${id}/documents/${id}`, {}, 'bytes'),
    ).rejects.toMatchObject({ code: 'draft_download_invalid' });
    expect(transport).toHaveBeenCalledOnce();
  },
);
it.each([
  ['application/pdf', [80, 75, 3, 4]],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', [37, 80, 68, 70, 45]],
] as const)(
  'rejects a document whose signature disagrees with MIME %s',
  async (mime, signature) => {
    const transport = vi.fn(
      async () => new Response(new Uint8Array(signature), { headers: { 'Content-Type': mime } }),
    );
    const api = new MobileApi(
      'https://api.example.invalid',
      () => 'synthetic',
      async () => undefined,
      () => {},
      transport,
    );
    await expect(
      api.request(`/api/v1/contracts/main-drafts/${id}/documents/${id}`, {}, 'bytes'),
    ).rejects.toMatchObject({ code: 'draft_download_invalid' });
  },
);
