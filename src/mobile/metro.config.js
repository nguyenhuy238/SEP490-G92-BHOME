const { getDefaultConfig } = require('expo/metro-config');
const config = getDefaultConfig(__dirname);

const staging = process.env.EXPO_PUBLIC_STAGING_WEB_PROXY === '1';
const production = process.env.EXPO_PUBLIC_PRODUCTION_WEB_PROXY === '1';
const product = process.env.EXPO_PUBLIC_PRODUCT_WEB_PROXY === '1';
const local = process.env.EXPO_PUBLIC_LOCAL_API_PROXY === '1';
if ([staging, production, product, local].filter(Boolean).length === 1) {
  const {
    stagingMobileProxy,
    productionMobileProxy,
    productMobileProxy,
  } = require('../../scripts/StagingMobileProxy.cjs');
  const proxy = production
    ? productionMobileProxy
    : product
      ? productMobileProxy
      : local
        ? (req, res, next) =>
            require('../../scripts/StagingMobileProxy.cjs').localDevelopmentMobileProxy(
              req,
              res,
              next,
              {
                apiOrigin: process.env.EXPO_PUBLIC_DEV_API_BASE_URL,
                caPath: require('node:path').resolve(
                  __dirname,
                  '../../.tools/mobile-tls/root-ca.cer',
                ),
              },
            )
        : stagingMobileProxy;
  const previous = config.server.enhanceMiddleware;
  config.server.enhanceMiddleware = (middleware, server) => {
    const fallback = previous ? previous(middleware, server) : middleware;
    return (req, res, next) => proxy(req, res, () => fallback(req, res, next));
  };
}

module.exports = config;
