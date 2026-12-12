import Constants from 'expo-constants';

// Development relays are explicit launcher opt-ins. Release builds always use
// the configured HTTPS API directly.
export function mobileRequestUrl(base: string, path: string): string {
  const origin = typeof document !== 'undefined' ? globalThis.location?.origin : undefined;
  const staging = process.env.EXPO_PUBLIC_STAGING_WEB_PROXY === '1';
  const production = process.env.EXPO_PUBLIC_PRODUCTION_WEB_PROXY === '1';
  const product = process.env.EXPO_PUBLIC_PRODUCT_WEB_PROXY === '1';
  const local = process.env.EXPO_PUBLIC_LOCAL_API_PROXY === '1';
  if (
    typeof __DEV__ !== 'undefined' &&
    __DEV__ &&
    local &&
    (base === process.env.EXPO_PUBLIC_API_BASE_URL ||
      base === process.env.EXPO_PUBLIC_DEV_API_BASE_URL) &&
    (path === '/health/ready' || path.startsWith('/api/v1/'))
  ) {
    // The workstation browser has its own trusted localhost certificate and
    // CORS policy. Preserve its selected HTTPS endpoint even when native
    // development uses a different LAN protocol or address.
    if (
      origin &&
      /^http:\/\/(localhost|127\.0\.0\.1):\d{1,5}$/.test(origin) &&
      /^https:\/\/(localhost|127\.0\.0\.1):\d{1,5}$/.test(base)
    )
      return base + path;
    const nativeHost = Constants.expoConfig?.hostUri;
    const relayOrigin =
      origin && /^http:\/\/(localhost|127\.0\.0\.1):\d{1,5}$/.test(origin)
        ? origin
        : nativeHost && /^\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}$/.test(nativeHost)
          ? `http://${nativeHost}`
          : undefined;
    if (relayOrigin) return relayOrigin + '/__bhome_local' + path;
  }
  if (
    typeof __DEV__ !== 'undefined' &&
    __DEV__ &&
    [staging, production, product].filter(Boolean).length === 1 &&
    base === process.env.EXPO_PUBLIC_API_BASE_URL &&
    origin &&
    /^http:\/\/(localhost|127\.0\.0\.1):\d{1,5}$/.test(origin) &&
    (path === '/health/ready' || path.startsWith('/api/v1/'))
  ) {
    if (staging && base === 'https://api-staging.103.146.23.157.sslip.io')
      return origin + '/__bhome_staging' + path;
    if (production && base === 'https://api.103.146.23.157.sslip.io')
      return origin + '/__bhome_production' + path;
    if (product && base === 'https://api.103.146.23.157.sslip.io')
      return origin + '/__bhome_product' + path;
  }
  return base + path;
}
