# syntax=docker/dockerfile:1.16.0@sha256:e2dd261f92e4b763d789984f6eab84be66ab4f5f08052316d8eb8f173593acf7
ARG DSH_COMMIT=841f76d3c51966375ebed9b25512ebce4ac02079
ARG DSH_TAG=dsh-v0.2.3-alpha.3
ARG DSH_REPOSITORY=https://github.com/MrDriftHub/deepseek-harness.git
ARG NODE_BASE=node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
ARG NPM_REGISTRY=https://registry.npmjs.org
ARG APT_MIRROR=http://deb.debian.org

FROM ${NODE_BASE} AS source
ARG DSH_COMMIT
ARG DSH_TAG
ARG DSH_REPOSITORY
WORKDIR /src/dsh
ADD --checksum=${DSH_COMMIT} ${DSH_REPOSITORY}#${DSH_TAG} ./

FROM source AS build
ARG DSH_COMMIT
ARG DSH_TAG
ARG NPM_REGISTRY
ARG APT_MIRROR
ENV CI=true DSH_TELEMETRY_DISABLED=1 DSH_CLIENT_COMMIT_HASH=${DSH_COMMIT} \
    PNPM_CONFIG_REGISTRY=${NPM_REGISTRY} npm_config_registry=${NPM_REGISTRY} npm_config_nodedir=/usr/local
RUN sed -i -E "s|^URIs: https?://deb[.]debian[.]org/|URIs: ${APT_MIRROR%/}/|" /etc/apt/sources.list.d/debian.sources \
 && apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates git python3 build-essential tar \
 && rm -rf /var/lib/apt/lists/* \
 && npm install --prefix /opt/pnpm --no-save --no-package-lock --no-audit --no-fund pnpm@11.28.5
ENV PATH=/opt/pnpm/node_modules/.bin:${PATH}

RUN --mount=type=cache,id=dsh-rc3-pnpm,target=/root/.local/share/pnpm/store,sharing=locked \
    pnpm install --frozen-lockfile
RUN pnpm run build:official --scope artifacts --serial

# Install the CLI and Web build from this checkout with their declared runtime dependencies.
RUN pnpm pack --recursive --filter @deepseek-ai/dsh --filter @deepseek-ai/dsh-web-app \
      --filter @deepseek-ai/dsh-web-frontend --pack-destination /tmp/dsh-release \
 && npm install --prefix /opt/dsh --omit=dev --include=optional --no-audit --no-fund \
      --package-lock=false /tmp/dsh-release/*.tgz

RUN test "$(/opt/dsh/node_modules/.bin/dsh --version)" = "${DSH_TAG#dsh-v}" \
 && install -d /opt/dsh/licenses \
 && cp LICENSE THIRD_PARTY_NOTICES.md /opt/dsh/licenses/

FROM ${NODE_BASE} AS runtime
ARG DSH_COMMIT
ARG DSH_TAG
ARG APT_MIRROR
LABEL org.opencontainers.image.source="https://github.com/MrDriftHub/deepseek-plugins" \
      org.opencontainers.image.revision="${DSH_COMMIT}" \
      org.opencontainers.image.version="${DSH_TAG}"
WORKDIR /opt/dsh
RUN sed -i -E "s|^URIs: https?://deb[.]debian[.]org/|URIs: ${APT_MIRROR%/}/|" /etc/apt/sources.list.d/debian.sources \
 && apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates openssh-client tar \
      fontconfig fonts-noto-core fonts-noto-cjk fonts-noto-color-emoji fonts-noto-mono \
 && rm -rf /var/lib/apt/lists/* \
 && install -d -m 0700 -o node -g node /var/lib/dsh /home/node/.ssh

COPY --from=build /opt/pnpm/node_modules/ /opt/pnpm/node_modules/
COPY --from=build /opt/dsh/node_modules/ ./node_modules/
COPY --from=build /opt/dsh/licenses/ ./licenses/
ENV DSH_HOME=/var/lib/dsh HOME=/home/node NODE_ENV=production
ENV PATH=/opt/dsh/node_modules/.bin:/opt/pnpm/node_modules/.bin:${PATH}
USER node
EXPOSE 3080
CMD ["sh", "-ec", "exec dsh web --host \"$(hostname -i)\" --port 3080 --no-open"]
