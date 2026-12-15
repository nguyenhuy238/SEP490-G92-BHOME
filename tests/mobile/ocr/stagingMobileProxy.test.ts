import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rootCertificates } from 'node:tls';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mobileRequestUrl } from '../../../src/mobile/src/lib/mobileRequestUrl';

const require = createRequire(import.meta.url);
const https = require('node:https');
const {
  stagingMobileProxy,
  productMobileProxy,
  localDevelopmentMobileProxy,
} = require('../../../scripts/StagingMobileProxy.cjs');
const staging = 'https://api-staging.103.146.23.157.sslip.io';
const route = '/api/v1/public/locations';
const product = 'https://api.103.146.23.157.sslip.io';
const environments = [
  { name: 'staging', base: staging, prefix: '/__bhome_staging', proxy: stagingMobileProxy },
  { name: 'product', base: product, prefix: '/__bhome_product', proxy: productMobileProxy },
];

describe('Local development relay host boundary', () => {
  function probe(host: string, peer: string, headers = {}, method = 'GET') {
    const directory = mkdtempSync(join(tmpdir(), 'bhome-relay-test-'));
    const caPath = join(directory, 'public-ca.pem');
    writeFileSync(caPath, rootCertificates[0]!);
    const request = vi.fn().mockReturnValue({ on: vi.fn(), destroy: vi.fn() });
    const req = {
      url: '/__bhome_local' + (method === 'GET' ? '/health/ready' : '/api/v1/auth/login'),
      method,
      socket: { remoteAddress: peer },
      headers: { host, ...headers },
      on: vi.fn(),
      pipe: vi.fn(),
    };
    const res = { writeHead: vi.fn(), end: vi.fn(), on: vi.fn() };
    res.writeHead.mockReturnValue(res);
    try {
      localDevelopmentMobileProxy(req, res, vi.fn(), {
        apiOrigin: 'https://192.168.1.53:7240',
        caPath,
        request,
      });
    } finally {
      rmSync(directory, { recursive: true });
    }
    return { request, res };
  }

  it.each([
    ['localhost:8081', '::1'],
    ['localhost:8081', '127.0.0.1'],
    ['127.0.0.1:8081', '::ffff:127.0.0.1'],
    ['192.168.1.53:8081', '192.168.1.54'],
  ])('forwards readiness and login from %s via %s with TLS validation', (host, peer) => {
    for (const method of ['GET', 'POST']) {
      const { request, res } = probe(host, peer, { origin: `http://${host}` }, method);
      expect(res.writeHead).not.toHaveBeenCalled();
      expect(request).toHaveBeenCalledExactlyOnceWith(
        new URL(
          'https://192.168.1.53:7240' + (method === 'GET' ? '/health/ready' : '/api/v1/auth/login'),
        ),
        expect.objectContaining({ method, rejectUnauthorized: true, ca: expect.any(String) }),
        expect.any(Function),
      );
    }
  });

  it.each([
    ['localhost:8081', '192.168.1.54', {}],
    ['localhost:8081', '8.8.8.8', {}],
    ['example.invalid:8081', '127.0.0.1', {}],
    ['192.168.1.53:8081', '8.8.8.8', {}],
    ['localhost:8081', '::1', { origin: 'http://localhost:9999' }],
    ['localhost:8081', '::1', { 'sec-fetch-site': 'cross-site' }],
    ['localhost:8081', '::1', { 'sec-fetch-site': 'same-site' }],
    ['localhost:8081', '::1', { 'sec-fetch-mode': 'navigate' }],
  ])('rejects unsafe host/peer/origin combinations: %s, %s, %o', (host, peer, headers) => {
    const { request, res } = probe(host, peer, headers);
    expect(request).not.toHaveBeenCalled();
    expect(res.writeHead).toHaveBeenCalledWith(403, { 'Cache-Control': 'no-store' });
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe.each(environments)('$name browser transport', ({ name, base, prefix }) => {
  function setup(origin = 'http://localhost:8081', enabled = '1', dev = true) {
    vi.stubEnv('EXPO_PUBLIC_STAGING_WEB_PROXY', name === 'staging' ? enabled : undefined);
    vi.stubEnv('EXPO_PUBLIC_PRODUCT_WEB_PROXY', name === 'product' ? enabled : undefined);
    vi.stubEnv('EXPO_PUBLIC_PRODUCTION_WEB_PROXY', undefined);
    vi.stubEnv('EXPO_PUBLIC_API_BASE_URL', base);
    vi.stubGlobal('__DEV__', dev);
    vi.stubGlobal('document', {});
    vi.stubGlobal('location', { origin });
  }

  it('uses the Metro relay only for the configured API origin in local development', () => {
    setup();
    expect(mobileRequestUrl(base, route)).toBe('http://localhost:8081' + prefix + route);
    expect(mobileRequestUrl(base, '/health/ready')).toBe(
      'http://localhost:8081' + prefix + '/health/ready',
    );
    expect(mobileRequestUrl('https://other.example.invalid', route)).toBe(
      'https://other.example.invalid' + route,
    );
  });

  it.each([
    ['https://example.invalid', '1', true],
    ['http://192.168.2.102:8081', '1', true],
    ['http://localhost:8081', '0', true],
    ['http://localhost:8081', '1', false],
  ])(
    'keeps the direct HTTPS API outside the explicit loopback dev mode',
    (origin, enabled, dev) => {
      setup(origin, enabled, dev);
      expect(mobileRequestUrl(base, route)).toBe(base + route);
    },
  );

  it('keeps native Expo Go on the direct HTTPS API', () => {
    setup();
    vi.stubGlobal('document', undefined);
    expect(mobileRequestUrl(base, route)).toBe(base + route);
  });
});

describe.each(environments)('Metro $name relay boundary', ({ base, prefix, proxy }) => {
  function request(overrides = {}, headers = {}) {
    const req = {
      url: prefix + route,
      method: 'GET',
      socket: { remoteAddress: '127.0.0.1' },
      headers: { host: 'localhost:8081', ...headers },
      ...overrides,
    };
    const res = { writeHead: vi.fn(), end: vi.fn() };
    res.writeHead.mockReturnValue(res);
    const next = vi.fn();
    proxy(req, res, next);
    return { res, next };
  }

  it('leaves Metro bundle and manifest routes intact', () => {
    const { next, res } = request({ url: '/status' });
    expect(next).toHaveBeenCalledOnce();
    expect(res.writeHead).not.toHaveBeenCalled();
  });

  it.each([
    [{ socket: { remoteAddress: '192.168.2.103' } }, {}],
    [{}, { host: 'example.invalid:8081' }],
    [{}, { origin: 'http://localhost:9999' }],
    [{}, { 'sec-fetch-site': 'cross-site' }],
    [{ method: 'POST' }, {}],
  ])('rejects non-local or cross-origin requests before forwarding', (overrides, headers) => {
    const { res } = request(overrides, headers);
    expect(res.writeHead).toHaveBeenCalledWith(403, { 'Cache-Control': 'no-store' });
  });

  it('rejects a normalized path outside the versioned API', () => {
    const { res } = request({ url: prefix + '/api/v1/../../private' });
    expect(res.writeHead).toHaveBeenCalledWith(400, { 'Cache-Control': 'no-store' });
  });

  it('forwards only to the fixed environment API without cookies or browser origin', () => {
    const upstream = new PassThrough();
    const forward = vi.spyOn(https, 'request').mockReturnValue(upstream);
    const req = Object.assign(new PassThrough(), {
      url: prefix + route,
      method: 'POST',
      socket: { remoteAddress: '127.0.0.1' },
      headers: {
        host: 'localhost:8081',
        origin: 'http://localhost:8081',
        authorization: 'Bearer synthetic-token',
        cookie: 'synthetic-cookie',
      },
    });
    proxy(req, new PassThrough(), vi.fn());
    expect(forward).toHaveBeenCalledExactlyOnceWith(
      new URL(base + route),
      {
        method: 'POST',
        headers: { authorization: 'Bearer synthetic-token' },
        timeout: 120000,
      },
      expect.any(Function),
    );
    req.destroy();
    upstream.destroy();
  });
});

const { productionMobileProxy } = createRequire(import.meta.url)(
  '../../../scripts/StagingMobileProxy.cjs',
);
const production = 'https://api.103.146.23.157.sslip.io';
const productionRoute = '/__bhome_production' + route;

describe('Production browser transport and relay', () => {
  it('isolates the explicit loopback Production relay from Staging and native/release builds', () => {
    vi.stubEnv('EXPO_PUBLIC_STAGING_WEB_PROXY', '0');
    vi.stubEnv('EXPO_PUBLIC_PRODUCTION_WEB_PROXY', '1');
    vi.stubEnv('EXPO_PUBLIC_PRODUCT_WEB_PROXY', undefined);
    vi.stubEnv('EXPO_PUBLIC_API_BASE_URL', production);
    vi.stubGlobal('__DEV__', true);
    vi.stubGlobal('document', {});
    vi.stubGlobal('location', { origin: 'http://localhost:8081' });
    expect(mobileRequestUrl(production, route)).toBe('http://localhost:8081' + productionRoute);
    expect(mobileRequestUrl(staging, route)).toBe(staging + route);
    vi.stubGlobal('document', undefined);
    expect(mobileRequestUrl(production, route)).toBe(production + route);
    vi.stubGlobal('document', {});
    vi.stubGlobal('__DEV__', false);
    expect(mobileRequestUrl(production, route)).toBe(production + route);
    vi.stubGlobal('__DEV__', true);
    vi.stubEnv('EXPO_PUBLIC_STAGING_WEB_PROXY', '1');
    expect(mobileRequestUrl(production, route)).toBe(production + route);
  });

  function probe(overrides = {}, headers = {}) {
    const upstream = { on: vi.fn(), destroy: vi.fn() };
    const request = vi.fn().mockReturnValue(upstream);
    const req = {
      url: productionRoute,
      method: 'GET',
      socket: { remoteAddress: '127.0.0.1' },
      headers: { host: 'localhost:8081', ...headers },
      on: vi.fn(),
      pipe: vi.fn(),
      ...overrides,
    };
    const res = { writeHead: vi.fn(), end: vi.fn(), on: vi.fn() };
    res.writeHead.mockReturnValue(res);
    const next = vi.fn();
    productionMobileProxy(req, res, next, request);
    return { request, res, next };
  }

  it('forwards only to the fixed HTTPS Production host, strips cookies and Origin', () => {
    const { request } = probe(
      {},
      {
        authorization: 'Bearer synthetic',
        cookie: 'private=synthetic',
        origin: 'http://localhost:8081',
        'x-bhome-client': 'web',
      },
    );
    expect(request).toHaveBeenCalledOnce();
    expect(String(request.mock.calls[0]![0])).toBe(production + route);
    expect(request.mock.calls[0]![1].headers).toEqual({ authorization: 'Bearer synthetic' });
  });

  it.each([
    [{ socket: { remoteAddress: '192.168.1.10' } }, {}],
    [{}, { host: 'other.example.invalid:8081' }],
    [{}, { origin: 'http://localhost:9999' }],
    [{}, { 'sec-fetch-site': 'cross-site' }],
    [{}, { 'sec-fetch-mode': 'navigate' }],
    [{ method: 'POST' }, {}],
  ])('blocks unsafe relay requests before connecting upstream', (overrides, headers) => {
    const { request, res } = probe(overrides, headers);
    expect(request).not.toHaveBeenCalled();
    expect(res.writeHead).toHaveBeenCalledWith(403, { 'Cache-Control': 'no-store' });
  });

  it('does not handle Staging paths or forward readiness or path traversal', () => {
    expect(probe({ url: '/__bhome_staging' + route }).next).toHaveBeenCalledOnce();
    expect(probe({ url: '/__bhome_production/health/ready' }).request).not.toHaveBeenCalled();
    expect(
      probe({ url: '/__bhome_production/api/v1/../../private' }).request,
    ).not.toHaveBeenCalled();
  });
});
