// Local launcher readiness only. Verify the private CA and hostname without installing trust globally.
const { readFileSync } = require('node:fs');
const { X509Certificate } = require('node:crypto');
const https = require('node:https');
const http = require('node:http');
function privateIpv4(address) {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(address)) return false;
  const [a, b, ...rest] = address.split('.').map(Number);
  return (
    [a, b, ...rest].every((n) => n <= 255) &&
    (a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31))
  );
}
function probeMobileApi(
  { address, ca, expectedAddress, timeoutMs = 2500, localHttp = false },
  get = localHttp ? http.get : https.get,
) {
  return new Promise((resolve) => {
    let settled = false;
    let request;
    const finish = (healthy) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(healthy);
    };
    // Cover DNS resolution as well as TCP/TLS/body, including an unresponsive host.
    const timer = setTimeout(() => {
      finish(false);
      request?.destroy();
    }, timeoutMs);
    try {
      if (localHttp && (!privateIpv4(address) || expectedAddress !== address)) return finish(false);
      const url = new URL(
        `${localHttp ? 'http' : 'https'}://${address}:${localHttp ? 5240 : 7240}/health/ready`,
      );
      if (url.hostname !== address || url.username || url.password) return finish(false);
      request = get(
        url,
        localHttp ? { family: 4 } : { ca, rejectUnauthorized: true, family: 4 },
        (response) => {
          response.on('error', () => finish(false));
          const actualAddress = response.socket.remoteAddress?.replace(/^::ffff:/, '');
          if (
            response.statusCode !== 200 ||
            (expectedAddress && actualAddress !== expectedAddress)
          ) {
            response.resume();
            return finish(false);
          }
          let body = '';
          response.setEncoding('utf8');
          response.on('data', (chunk) => {
            body += chunk;
            if (body.length > 64) {
              finish(false);
              request?.destroy();
            }
          });
          response.on('end', () => finish(body.trim() === 'Healthy'));
        },
      );
      request.on('error', () => finish(false));
    } catch {
      finish(false);
    }
  });
}

module.exports = { probeMobileApi };
if (require.main === module) {
  const [address, certificate, expectedAddress, timeout = '2500', mode = 'https'] =
    process.argv.slice(2);
  try {
    const timeoutMs = Number(timeout);
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000)
      throw new Error('Invalid probe timeout.');
    if (!['http', 'https'].includes(mode)) throw new Error('Invalid probe mode.');
    const localHttp = mode === 'http';
    const ca = localHttp ? undefined : new X509Certificate(readFileSync(certificate)).toString();
    probeMobileApi({ address, ca, expectedAddress, timeoutMs, localHttp }).then((healthy) => {
      // This one-shot probe must also stop pending OS DNS work after the deadline.
      process.exit(healthy ? 0 : 1);
    });
  } catch {
    process.exitCode = 1;
  }
}
