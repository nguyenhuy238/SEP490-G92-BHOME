const https = require('node:https');
const { readFileSync } = require('node:fs');
const { STAGING_API_URL } = require('./Start-StagingMobile.cjs');
const { PRODUCT_API_URL } = require('./Start-ProductMobile.cjs');
const { PRODUCTION_API_URL } = require('./Start-ProductionMobile.cjs');

const requestHeaders = [
  'accept',
  'authorization',
  'content-type',
  'content-length',
  'idempotency-key',
  'if-match',
  'if-none-match',
  'range',
];
const responseHeaders = [
  'content-type',
  'content-length',
  'content-disposition',
  'content-encoding',
  'x-correlation-id',
  'etag',
  'retry-after',
  'content-range',
];

function deployedMobileProxy(req, res, next, prefix, apiOrigin, request = https.request) {
  if (!req.url?.startsWith(prefix + '/')) return next();
  const fail = (status) => res.writeHead(status, { 'Cache-Control': 'no-store' }).end();
  // Metro is reachable on LAN for Expo Go, but its API relay is loopback-only.
  const peer = req.socket.remoteAddress;
  const host = req.headers.host;
  if (
    !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(peer) ||
    !/^(localhost|127\.0\.0\.1):\d{1,5}$/.test(host ?? '') ||
    (req.headers.origin && req.headers.origin !== `http://${host}`) ||
    ['cross-site', 'same-site'].includes(req.headers['sec-fetch-site']) ||
    req.headers['sec-fetch-mode'] === 'navigate'
  )
    return fail(403);
  const route = req.url.slice(prefix.length);
  if (route === '/health/ready' && req.method === 'GET') return fail(404);
  if (
    !route.startsWith('/api/v1/') ||
    !['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)
  )
    return fail(404);
  if (!['GET', 'HEAD'].includes(req.method) && req.headers.origin !== `http://${host}`)
    return fail(403);
  // Native fetch has no Origin header. Requests with a browser Origin must match
  // the Metro host; no cookies are forwarded, so mutations rely on bearer auth.
  let target;
  try {
    target = new URL(route, apiOrigin);
  } catch {
    return fail(400);
  }
  if (target.origin !== apiOrigin || !target.pathname.startsWith('/api/v1/')) return fail(400);

  const headers = Object.fromEntries(
    requestHeaders
      .filter((key) => req.headers[key] !== undefined)
      .map((key) => [key, req.headers[key]]),
  );
  // No cookies, forwarded identity, custom auth mode or browser Origin are relayed.
  // The remote API still validates every bearer token and permission.
  const upstream = request(target, { method: req.method, headers, timeout: 120000 }, (response) => {
    if (response.statusCode >= 300 && response.statusCode < 400 && response.statusCode !== 304) {
      response.resume();
      return fail(502);
    }
    const allowed = Object.fromEntries(
      responseHeaders
        .filter((key) => response.headers[key] !== undefined)
        .map((key) => [key, response.headers[key]]),
    );
    res.writeHead(response.statusCode, {
      ...allowed,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    });
    response.on('error', () => res.destroy());
    response.pipe(res);
  });
  upstream.on('timeout', () => upstream.destroy());
  upstream.on('error', () => (res.headersSent ? res.destroy() : fail(502)));
  req.on('aborted', () => upstream.destroy());
  res.on('close', () => upstream.destroy());
  req.pipe(upstream);
}

function stagingMobileProxy(req, res, next) {
  return deployedMobileProxy(req, res, next, '/__bhome_staging', STAGING_API_URL);
}

function productionMobileProxy(req, res, next, request = https.request) {
  return deployedMobileProxy(req, res, next, '/__bhome_production', PRODUCTION_API_URL, request);
}

function productMobileProxy(req, res, next) {
  return deployedMobileProxy(req, res, next, '/__bhome_product', PRODUCT_API_URL);
}

function localDevelopmentMobileProxy(
  req,
  res,
  next,
  { apiOrigin, caPath, request = https.request },
) {
  const prefix = '/__bhome_local';
  if (!req.url?.startsWith(prefix + '/')) return next();
  const fail = (status) => res.writeHead(status, { 'Cache-Control': 'no-store' }).end();
  const host = req.headers.host;
  const peer = req.socket.remoteAddress?.replace(/^::ffff:/, '');
  const privateIpv4 = (value) => {
    const parts = value.split('.').map(Number);
    return (
      /^\d{1,3}(?:\.\d{1,3}){3}$/.test(value) &&
      parts.every((part) => part <= 255) &&
      (parts[0] === 10 ||
        (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
        (parts[0] === 192 && parts[1] === 168))
    );
  };
  const loopbackHost = /^(localhost|127\.0\.0\.1):\d{1,5}$/.test(host ?? '');
  const loopbackPeer = peer === '127.0.0.1' || peer === '::1';
  const lanHost =
    /^\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}$/.test(host ?? '') &&
    privateIpv4(host.slice(0, host.lastIndexOf(':')));
  // Browser loopback and native LAN clients share this development relay.
  // A loopback Host must also come from a loopback socket.
  if (
    !(loopbackHost ? loopbackPeer : lanHost && (loopbackPeer || (peer && privateIpv4(peer)))) ||
    (req.headers.origin && req.headers.origin !== `http://${host}`) ||
    ['cross-site', 'same-site'].includes(req.headers['sec-fetch-site']) ||
    req.headers['sec-fetch-mode'] === 'navigate'
  )
    return fail(403);
  const route = req.url.slice(prefix.length);
  if (
    !(route === '/health/ready' && req.method === 'GET') &&
    (!route.startsWith('/api/v1/') ||
      !['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method))
  )
    return fail(404);
  const headers = Object.fromEntries(
    requestHeaders
      .filter((key) => req.headers[key] !== undefined)
      .map((key) => [key, req.headers[key]]),
  );
  let ca;
  let target;
  try {
    ca = new (require('node:crypto').X509Certificate)(readFileSync(caPath)).toString();
    target = new URL(route, apiOrigin);
    if (target.origin !== apiOrigin || !/^https:\/\/\d{1,3}(?:\.\d{1,3}){3}:7240$/.test(apiOrigin))
      return fail(503);
  } catch {
    return fail(503);
  }
  const upstream = request(
    target,
    {
      method: req.method,
      headers,
      ca,
      rejectUnauthorized: true,
      timeout: 120000,
    },
    (response) => {
      if (response.statusCode >= 300 && response.statusCode < 400 && response.statusCode !== 304) {
        response.resume();
        return fail(502);
      }
      const allowed = Object.fromEntries(
        responseHeaders
          .filter((key) => response.headers[key] !== undefined)
          .map((key) => [key, response.headers[key]]),
      );
      res.writeHead(response.statusCode, {
        ...allowed,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      response.on('error', () => res.destroy());
      response.pipe(res);
    },
  );
  upstream.on('timeout', () => upstream.destroy());
  upstream.on('error', () => (res.headersSent ? res.destroy() : fail(502)));
  req.on('aborted', () => upstream.destroy());
  res.on('close', () => upstream.destroy());
  req.pipe(upstream);
}

module.exports = {
  stagingMobileProxy,
  productionMobileProxy,
  productMobileProxy,
  localDevelopmentMobileProxy,
};
