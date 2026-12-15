// Plaintext is an explicit workstation-only opt-in, never a TLS validation bypass.
export function localHttpEnabled(): boolean {
  return (
    typeof __DEV__ !== 'undefined' &&
    __DEV__ &&
    process.env.EXPO_PUBLIC_DEV_LOCAL_HTTP === 'true' &&
    process.env.EXPO_PUBLIC_API_BASE_URL === 'https://localhost:7240'
  );
}

export function isPrivateIpv4(host: string): boolean {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return false;
  const parts = host.split('.').map(Number);
  return (
    parts.every((part) => part <= 255) &&
    (parts[0] === 10 ||
      (parts[0] === 192 && parts[1] === 168) ||
      (parts[0] === 172 && parts[1]! >= 16 && parts[1]! <= 31))
  );
}

export function isAllowedLocalHttp(url: URL): boolean {
  return (
    localHttpEnabled() &&
    url.protocol === 'http:' &&
    url.port === '5240' &&
    isPrivateIpv4(url.hostname) &&
    url.origin === process.env.EXPO_PUBLIC_DEV_API_BASE_URL
  );
}
