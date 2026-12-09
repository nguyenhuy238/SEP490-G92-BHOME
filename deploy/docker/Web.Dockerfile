FROM node:22-alpine AS build
WORKDIR /source
COPY package.json package-lock.json ./
COPY packages/client-core/package.json packages/client-core/package.json
COPY src/owner-web/package.json src/owner-web/package.json
COPY src/public-web/package.json src/public-web/package.json
COPY src/mobile/package.json src/mobile/package.json
# npm occasionally omits the platform-specific optional Rolldown binding while
# reporting a successful clean install. Recover only the exact version already
# pinned by the lockfile; never update the lock or accept a newer native binary.
RUN npm ci --no-fund --no-audit \
    && binding="@rolldown/binding-linux-$(node -p 'process.arch')-musl" \
    && if ! node -e "require(process.argv[1])" "$binding" >/dev/null 2>&1; then \
         version="$(node -p "require('./package-lock.json').packages['node_modules/' + process.argv[1]].version" "$binding")" \
         && test -n "$version" \
         && npm install --no-save --no-package-lock --no-fund --no-audit "$binding@$version"; \
       fi \
    && node -e "const name=process.argv[1]; const expected=require('./package-lock.json').packages['node_modules/'+name]; const actual=require('./node_modules/'+name+'/package.json'); if(!expected || expected.version!==actual.version) process.exit(1); require(name)" "$binding"
ARG APP=owner-web
COPY tsconfig.base.json ./
COPY packages/client-core/ packages/client-core/
COPY src/${APP}/ src/${APP}/
# Owner typecheck includes regression tests importing this canonical fixture.
# Keep the Docker build context consistent with a clean source checkout.
COPY tests/fixtures/contract-template-guidance/backend-cases.json tests/fixtures/contract-template-guidance/backend-cases.json
COPY scripts/Verify-WebArtifact.cjs scripts/Verify-WebArtifact.cjs
ARG VITE_API_BASE_URL
ARG VITE_DEPLOYMENT_ENVIRONMENT
ARG BHOME_REVISION
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL
ENV VITE_DEPLOYMENT_ENVIRONMENT=$VITE_DEPLOYMENT_ENVIRONMENT
ENV VITE_API_MODE=api
RUN test "$APP" = "owner-web" -o "$APP" = "public-web" \
    && test -n "$VITE_API_BASE_URL" \
    && test -n "$VITE_DEPLOYMENT_ENVIRONMENT" \
    && npm run build --workspace ./src/$APP \
    && node scripts/Verify-WebArtifact.cjs src/$APP/dist "$VITE_DEPLOYMENT_ENVIRONMENT" "$VITE_API_BASE_URL" "$APP" "$BHOME_REVISION" \
    && cp -r src/$APP/dist /web

FROM nginxinc/nginx-unprivileged:stable-alpine
COPY deploy/docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /web/ /usr/share/nginx/html/
EXPOSE 8080
