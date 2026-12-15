import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiBaseUrl, checkApiConnection, MobileApi } from '../../../src/mobile/src/lib/api';
import { resolveApiEndpoint } from '../../../src/mobile/src/lib/apiEndpoint';
import { MobileSessions } from '../../../src/mobile/src/lib/sessions';
import { mobileRequestUrl } from '../../../src/mobile/src/lib/mobileRequestUrl';

const local = 'http://192.168.1.53:5240';
const sentinel = 'https://localhost:7240';
beforeEach(() => {
  vi.stubGlobal('__DEV__', true);
  vi.stubEnv('EXPO_PUBLIC_DEV_LOCAL_HTTP', 'true');
  vi.stubEnv('EXPO_PUBLIC_API_BASE_URL', sentinel);
  vi.stubEnv('EXPO_PUBLIC_DEV_API_BASE_URL', local);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('uses the explicitly opted-in LAN origin in native dev and preserves browser HTTPS', () => {
  const settings = { development: true, configuredUrl: sentinel, developmentUrl: local };
  expect(resolveApiEndpoint(settings)).toBe(local);
  expect(resolveApiEndpoint({ ...settings, browserHostname: 'localhost' })).toBe(sentinel);
  expect(resolveApiEndpoint({ ...settings, development: false })).toBe(sentinel);
  expect(apiBaseUrl(local)).toBe(local);
});

it.each(['http://localhost:8081', 'http://127.0.0.1:8081'])(
  'connects the browser at %s directly to HTTPS localhost when native uses HTTP',
  async (origin) => {
    vi.stubEnv('EXPO_PUBLIC_LOCAL_API_PROXY', '1');
    vi.stubGlobal('document', {});
    vi.stubGlobal('location', { origin });
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response('Healthy'));
    await checkApiConnection(sentinel, fetcher);
    expect(fetcher).toHaveBeenCalledWith(
      sentinel + '/health/ready',
      expect.objectContaining({ credentials: 'omit', cache: 'no-store' }),
    );
    expect(mobileRequestUrl(sentinel, '/api/v1/auth/login')).toBe(sentinel + '/api/v1/auth/login');
  },
);

it.each([
  'http://192.168.1.54:5240',
  'http://192.168.1.53:7240',
  'http://8.8.8.8:5240',
  'http://api.example.invalid:5240',
  'http://localhost:5240',
  'http://user:pass@192.168.1.53:5240',
  local + '/api/v1/',
  local + '?x=1',
  local + '#fragment',
])('rejects HTTP other than the launcher-selected private origin: %s', (url) => {
  expect(() => apiBaseUrl(url)).toThrow();
});

it('does not allow public HTTP even if that URL is injected into the development env', () => {
  const url = 'http://8.8.8.8:5240';
  vi.stubEnv('EXPO_PUBLIC_DEV_API_BASE_URL', url);
  expect(() => apiBaseUrl(url)).toThrow();
});

it('requires both opt-in and debug and rejects local HTTP in deployed launches', () => {
  vi.stubEnv('EXPO_PUBLIC_DEV_LOCAL_HTTP', 'false');
  expect(() => apiBaseUrl(local)).toThrow();
  vi.stubEnv('EXPO_PUBLIC_DEV_LOCAL_HTTP', 'true');
  vi.stubGlobal('__DEV__', false);
  expect(() => apiBaseUrl(local)).toThrow();
  expect(() => resolveApiEndpoint({ development: false, configuredUrl: local })).toThrow();
  vi.stubGlobal('__DEV__', true);
  vi.stubEnv('EXPO_PUBLIC_API_BASE_URL', 'https://api.example.invalid');
  expect(() => apiBaseUrl(local)).toThrow();
  expect(apiBaseUrl('https://api.example.invalid')).toBe('https://api.example.invalid');
});

it('probes HTTP without credentials and allows the same validated origin for synthetic authenticated requests', async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response('Healthy'))
    .mockResolvedValueOnce(new Response('{}'));
  await checkApiConnection(local, fetcher);
  expect(fetcher).toHaveBeenCalledWith(
    local + '/health/ready',
    expect.objectContaining({ credentials: 'omit', redirect: 'error' }),
  );
  const api = new MobileApi(
    local,
    () => 'synthetic-token',
    async () => undefined,
    () => {},
    fetcher,
  );
  await api.request('/api/v1/synthetic');
  expect(fetcher.mock.calls[1]?.[0]).toBe(local + '/api/v1/synthetic');
  expect(new Headers(fetcher.mock.calls[1]?.[1]?.headers).get('Authorization')).toBe(
    'Bearer synthetic-token',
  );
});

it('never reuses a saved HTTPS refresh token after switching the workstation to HTTP', async () => {
  let saved: string | null = JSON.stringify({
    base: 'https://192.168.1.53:7240',
    refreshToken: 'synthetic-old',
    serverId: 'ca-a',
  });
  const fetcher = vi.fn<typeof fetch>();
  const manager = new MobileSessions(
    {
      read: async () => saved,
      write: async (value) => {
        saved = value;
      },
      remove: async () => {
        saved = null;
      },
    },
    local,
    fetcher,
    'ca-a',
  );
  await manager.restore();
  expect(fetcher).not.toHaveBeenCalled();
  expect(saved).toBeNull();
  expect(manager.snapshot).toMatchObject({ baseUrl: local, ready: true, session: null });
});
