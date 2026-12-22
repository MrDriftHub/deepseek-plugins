# syntax=docker/dockerfile:1.16.0@sha256:e2dd261f92e4b763d789984f6eab84be66ab4f5f08052316d8eb8f173593acf7
ARG DSH_COMMIT=841f76d3c51966375ebed9b25512ebce4ac02079
ARG DSH_TAG=dsh-v0.2.3-alpha.3
ARG DSH_REPOSITORY=https://github.com/MrDriftHub/deepseek-harness.git
ARG NODE_BASE=node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
ARG NPM_REGISTRY=https://registry.npmjs.org
ARG APT_MIRROR=https://deb.debian.org

# Use the pinned release unless a verified Git archive is provided as dsh-source.
FROM scratch AS dsh-source
ARG DSH_COMMIT
ARG DSH_TAG
ARG DSH_REPOSITORY
ADD --checksum=${DSH_COMMIT} ${DSH_REPOSITORY}#${DSH_TAG} /

FROM ${NODE_BASE} AS build
WORKDIR /src/dsh
COPY --from=dsh-source / ./
ARG DSH_COMMIT
ARG DSH_TAG
ARG NPM_REGISTRY
ARG APT_MIRROR
ARG TARGETARCH
ENV CI=true DSH_TELEMETRY_DISABLED=1 DSH_CLIENT_COMMIT_HASH=${DSH_COMMIT} \
    PNPM_CONFIG_REGISTRY=${NPM_REGISTRY} npm_config_registry=${NPM_REGISTRY} npm_config_nodedir=/usr/local
RUN sed -i -E "s|^URIs: https?://deb[.]debian[.]org/|URIs: ${APT_MIRROR%/}/|" /etc/apt/sources.list.d/debian.sources \
 && node -p 'require("node:tls").rootCertificates.join("\n")' > /tmp/build-ca.pem \
 && apt-get -o Acquire::Retries=3 -o Acquire::https::CaInfo=/tmp/build-ca.pem update \
 && apt-get -o Acquire::Retries=3 -o Acquire::https::CaInfo=/tmp/build-ca.pem install -y --no-install-recommends ca-certificates git python3 build-essential tar \
 && rm -rf /var/lib/apt/lists/* /tmp/build-ca.pem \
 && npm install --prefix /opt/pnpm --no-save --no-package-lock --no-audit --no-fund pnpm@11.28.5
ENV PATH=/opt/pnpm/node_modules/.bin:${PATH}

RUN --mount=type=cache,id=dsh-alpha3-pnpm-$TARGETARCH,target=/root/.local/share/pnpm/store,sharing=locked \
    pnpm install --frozen-lockfile

# The compatibility plugin owns release-specific source patches.
COPY plugins/packages/dsh-plugin-compat-harness/patches/subagent-execution.patch /tmp/compat/patches/
COPY plugins/packages/dsh-plugin-compat-harness/scripts/apply-patches.sh /tmp/compat/scripts/
RUN sh /tmp/compat/scripts/apply-patches.sh "$DSH_COMMIT"

RUN pnpm run build:official --scope artifacts --serial

# Published workspace:~ ranges can resolve to a newer Cordis than this tag.
# Share the release's exact vendor versions between npm and the exported Profile.
RUN node <<'JS'
const { globSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const overrides = {}
for (const file of globSync(['vendor/*/package.json', 'vendor/im/*/package.json']).sort()) {
  const { name, version } = JSON.parse(readFileSync(file, 'utf8'))
  if (name.startsWith('@deepseek-ai/')) overrides[name] = version
}
mkdirSync('/opt/dsh', { recursive: true })
writeFileSync('/opt/dsh/package.json', JSON.stringify({ private: true, overrides }))
JS

# Install the CLI and Web build from this checkout with their declared runtime dependencies.
RUN pnpm pack --recursive --filter @deepseek-ai/dsh --filter @deepseek-ai/dsh-web-app \
      --filter @deepseek-ai/dsh-web-frontend --filter @deepseek-ai/dsh-subagent \
      --pack-destination /tmp/dsh-release \
 && npm install --prefix /opt/dsh --omit=dev --include=optional --no-audit --no-fund \
      --package-lock=false /tmp/dsh-release/*.tgz

# The official profile fixes its own title. Rebuild only the Web layout with
# the public client variable so session titles keep the host's formatting.
ARG DSH_CLIENT_TITLE=YuJun
RUN test -n "$DSH_CLIENT_TITLE" \
 && DSH_CLIENT_TITLE="$DSH_CLIENT_TITLE" DSH_CLIENT_BUILD_PROFILE=official DSH_CLIENT_VERSION="${DSH_TAG#dsh-v}" \
    pnpm --filter @deepseek-ai/dsh-client-ui-layout run bundle --config-loader native --env.DSH_BUILD_FACE client \
 && install -m 0644 packages/client/ui-layout/lib/client.js packages/client/ui-layout/lib/client.js.map \
      /opt/dsh/node_modules/@deepseek-ai/dsh-client-ui-layout/lib/ \
 && grep -Fq -- "$DSH_CLIENT_TITLE" /opt/dsh/node_modules/@deepseek-ai/dsh-client-ui-layout/lib/client.js

# The published Web workspace opens the latest project on startup. Rebuild this
# client separately so an authorized ordinary-chat home can own initial navigation.
COPY plugins/packages/dsh-plugin-compat-harness/patches/workspace-startup.patch /tmp/compat/patches/
COPY plugins/packages/dsh-plugin-compat-harness/scripts/apply-workspace-patch.sh /tmp/compat/scripts/
RUN sh /tmp/compat/scripts/apply-workspace-patch.sh \
 && pnpm exec tsc -p packages/client/ui-workspace/tsconfig.client.json \
 && DSH_CLIENT_BUILD_PROFILE=official DSH_CLIENT_VERSION="${DSH_TAG#dsh-v}" \
    pnpm --filter @deepseek-ai/dsh-client-ui-workspace run bundle --config-loader native --env.DSH_BUILD_FACE client \
 && install -m 0644 packages/client/ui-workspace/lib/client.js packages/client/ui-workspace/lib/client.js.map \
      /opt/dsh/node_modules/@deepseek-ai/dsh-client-ui-workspace/lib/ \
 && grep -Fq DSH_EXTERNAL_SESSION_HOME /opt/dsh/node_modules/@deepseek-ai/dsh-client-ui-workspace/lib/client.js

RUN grep -Eq "['\"]platform[.]subagentExecution['\"]" /opt/dsh/node_modules/@deepseek-ai/dsh-subagent/lib/index.js \
 && install -d /opt/dsh/licenses \
 && cp LICENSE THIRD_PARTY_NOTICES.md /opt/dsh/licenses/

FROM ${NODE_BASE} AS server-base
ARG DSH_COMMIT
ARG DSH_TAG
ARG APT_MIRROR
LABEL org.opencontainers.image.source="https://github.com/MrDriftHub/deepseek-plugins" \
      org.opencontainers.image.revision="${DSH_COMMIT}" \
      org.opencontainers.image.version="${DSH_TAG}"
WORKDIR /opt/dsh
RUN sed -i -E "s|^URIs: https?://deb[.]debian[.]org/|URIs: ${APT_MIRROR%/}/|" /etc/apt/sources.list.d/debian.sources \
 && node -p 'require("node:tls").rootCertificates.join("\n")' > /tmp/build-ca.pem \
 && apt-get -o Acquire::Retries=3 -o Acquire::https::CaInfo=/tmp/build-ca.pem update \
 && apt-get -o Acquire::Retries=3 -o Acquire::https::CaInfo=/tmp/build-ca.pem install -y --no-install-recommends ca-certificates openssh-client tar libarchive13 python3-seccomp \
      fontconfig fonts-noto-core fonts-noto-cjk fonts-noto-color-emoji fonts-noto-mono \
 && rm -rf /var/lib/apt/lists/* /tmp/build-ca.pem \
 && install -d -m 0700 -o node -g node /var/lib/dsh

ENV DSH_HOME=/var/lib/dsh HOME=/home/node NODE_ENV=production
FROM server-base AS runtime
COPY --from=build /opt/dsh/node_modules/ ./node_modules/
COPY --from=build /opt/dsh/licenses/ ./licenses/
RUN <<'EOF'
set -eu
cat > /usr/local/bin/dsh-web-address <<'JS'
#!/usr/bin/env node
const { networkInterfaces } = require('node:os')
const { readFileSync } = require('node:fs')
const routes = readFileSync('/proc/net/route', 'utf8').trim().split('\n').map(line => line.trim().split(/\s+/))
const route = routes.find(row => row[1] === '00000000')
const address = route && networkInterfaces()[route[0]]?.find(entry => entry.family === 'IPv4')
if (!address) throw new Error('Web has no IPv4 address on the default Docker network')
console.log(address.address)
JS
chmod 0755 /usr/local/bin/dsh-web-address
EOF
ENV PATH=/opt/dsh/node_modules/.bin:${PATH}
USER node
EXPOSE 3080
CMD ["sh", "-ec", "exec dsh web --host \"$(dsh-web-address)\" --port 3080 --no-open"]

# 生成挂载文件。构建上下文为版本根目录，按部署机 CPU 选择 linux/arm64 或 linux/amd64。
# 首次部署直接导出到宿主机。已有站点保留 conf，不重复初始化。
# volumes="$HOME/docker-data/deepseek-harness/volumes"
# [ ! -e "$volumes" ] && docker buildx build --platform linux/arm64 -f docker/dsh/Dockerfile --target volumes-init --output "type=local,dest=$volumes" .
# 更新只导出同批的 package.json 和 node_modules，目标必须是新的暂存目录。
# docker buildx build --platform linux/arm64 -f docker/dsh/Dockerfile --target volumes --output type=local,dest=./plugins/.cache/web-next .
# 验证后停止 Web，成对替换这两项再启动。失败时成对还原，保留站点 conf。
# 目标机无需安装依赖。构建上下文排除了宿主机的部署目录。

# Optional named context for archives outside the version directory.
FROM scratch AS plugin-inputs

FROM build AS plugin-catalog
WORKDIR /opt/dsh
ARG PLUGIN_EXTERNAL_ROOT
COPY plugins/scripts/build/web-profile.mjs ./
RUN --mount=type=bind,target=/release \
    --mount=type=bind,from=plugin-inputs,target=/external \
    --mount=type=secret,id=plugin_token,uid=1000 \
    node web-profile.mjs --prepare

# Only the build machine resolves packages. The service never needs the archives or pnpm store.
FROM runtime AS installed
ARG NPM_REGISTRY
ARG TARGETARCH
COPY --from=build /opt/pnpm/node_modules/ /opt/pnpm/node_modules/
COPY --from=build /opt/dsh/package.json ./
COPY --from=plugin-catalog --chown=node:node /tmp/selected/ /tmp/selected/
COPY plugins/scripts/build/web-profile.mjs ./
ENV PATH=/opt/pnpm/node_modules/.bin:${PATH} pnpm_config_registry=${NPM_REGISTRY} \
    pnpm_config_store_dir=/home/node/.pnpm-store pnpm_config_cache_dir=/home/node/.cache/pnpm \
    pnpm_config_prefer_offline=true pnpm_config_package_import_method=copy
RUN --mount=type=cache,id=dsh-web-meta-v12-$TARGETARCH,target=/home/node/.cache/pnpm,uid=1000,gid=1000,sharing=locked \
    --mount=type=cache,id=dsh-web-deps-v11-$TARGETARCH,target=/home/node/.pnpm-store,uid=1000,gid=1000,sharing=locked \
    node web-profile.mjs --install
# The hoisted tree runs directly. These files only describe the temporary pnpm project.
WORKDIR /var/lib/dsh/profiles/web/node_modules
RUN rm -f .modules.yaml .pnpm-workspace-state-v1.json .pnpm/lock.yaml && rmdir .pnpm

FROM scratch AS volumes
COPY --from=installed /var/lib/dsh/profiles/web/package.json /package.json
COPY --from=installed /var/lib/dsh/profiles/web/node_modules/ /node_modules/

FROM volumes AS volumes-init
WORKDIR /conf
COPY --chmod=0600 docker/dsh/.env.example ./.env
COPY --from=installed --chmod=0600 /var/lib/dsh/profiles/web/cordis.patch.yml ./cordis.patch.yml

FROM runtime AS dsh
LABEL io.github.mrdrifthub.deepseek-plugins.mounts="conf-package-modules"
USER root
RUN apt-get -o Acquire::Retries=3 update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends nginx-light \
 && rm -rf /var/lib/apt/lists/*
# Host bind mounts are read-only. DSH writes its generated cordis.yml in their parent.
RUN install -d -m 0700 -o node -g node "$DSH_HOME/profiles" "$DSH_HOME/profiles/web" \
      "$DSH_HOME/storages" "$DSH_HOME/storages/ui-chat" \
 && ln -s /run/dsh-config/cordis.patch.yml "$DSH_HOME/profiles/web/cordis.patch.yml" \
 && ln -s /run/dsh-config/plugin-capabilities.json "$DSH_HOME/storages/ui-chat/plugin-capabilities.json"
# Keep the account isolation rules in the image, independently of the mounted Profile.
RUN --mount=type=bind,source=plugins/packages,target=/bundles \
    mkdir packages && cd /bundles && cp --parents dsh-plugin-core-*/cordis.patch.yml dsh-plugin-system-*/cordis.patch.yml /opt/dsh/packages/
USER node
COPY plugins/scripts/check/web-profile.mjs ./scripts/check/
COPY <<'WEB_START' /opt/dsh/entrypoint.sh
#!/bin/bash
# An empty authority selects the local HTTP endpoint.
set -euo pipefail
umask 077
# Check the same mounted Profile and site overrides the official loader will use.
test -f "$DSH_HOME/profiles/web/package.json" && test -d "$DSH_HOME/profiles/web/node_modules" || {
  echo "Mount the Web package.json and node_modules before starting DSH." >&2
  exit 1
}
node /opt/dsh/scripts/check/web-profile.mjs
config=/run/dsh-config
# Optional site credentials must be private regular files for the official provider.
for name in .credentials.yaml .anonymous-user-id; do
  if [[ -f "$config/$name" && ! -e "$DSH_HOME/$name" ]]; then
    install -m 0600 "$config/$name" "$DSH_HOME/$name"
  fi
done
# Match Docker env-file semantics for literal values, including passwords containing # or =.
while IFS= read -r line || [[ -n "$line" ]]; do
  line=${line%$'\r'}
  [[ $line =~ ^[[:space:]]*(#|$) ]] && continue
  if [[ ! $line =~ ^DSH_[A-Z0-9_]+= || $line == DSH_HOME=* ]]; then
    echo 'Invalid .env entry. Use DSH_NAME=value.' >&2
    exit 1
  fi
  export "$line"
done < "$config/.env"
if [[ ! ${DSH_PERSISTENCE_POSTGRES_URL:-} =~ [^[:space:]] ]]; then
  echo 'Set DSH_PERSISTENCE_POSTGRES_URL to the PostgreSQL connection URL.' >&2
  exit 1
fi
export DSH_CONFIG_DIR="$config"
if [[ -z ${DSH_WEB_AUTHORITY:-} ]]; then
  unset DSH_AUTH_PROXY_SECRET
  exec dsh web --host "$(dsh-web-address)" --port 3080 --no-open
fi
if [[ -z ${DSH_AUTH_PROXY_SECRET:-} ]]; then
  DSH_AUTH_PROXY_SECRET=$(node -p 'require("node:crypto").randomBytes(32).toString("hex")')
  export DSH_AUTH_PROXY_SECRET
fi
node -e '
  const [ip, port, ...rest] = (process.env.DSH_WEB_AUTHORITY || "").split(":")
  if (rest.length || !require("node:net").isIPv4(ip) || !/^[1-9][0-9]{0,4}$/.test(port || "") || +port > 65535)
    throw new Error("Set DSH_WEB_AUTHORITY to the browser-facing IPv4:port")
  if (!/^[A-Za-z0-9_-]{32,256}$/.test(process.env.DSH_AUTH_PROXY_SECRET || ""))
    throw new Error("Set DSH_AUTH_PROXY_SECRET in .env")
'
dir=$(mktemp -d /tmp/dsh-https.XXXXXXXX)
cat > "$dir/nginx.conf" <<EOF
pid $dir/nginx.pid;
error_log stderr warn;
events { worker_connections 1024; }
http {
  access_log off;
  server_tokens off;
  client_body_temp_path $dir/client;
  proxy_temp_path $dir/proxy;
  fastcgi_temp_path $dir/fastcgi;
  uwsgi_temp_path $dir/uwsgi;
  scgi_temp_path $dir/scgi;
  map \$http_upgrade \$connection_upgrade { default upgrade; '' close; }
  server {
    listen 8443 ssl;
    ssl_certificate /run/dsh-config/tls.crt;
    ssl_certificate_key /run/dsh-config/tls.key;
    ssl_protocols TLSv1.2 TLSv1.3;
    if (\$http_host != "$DSH_WEB_AUTHORITY") { return 403; }
    client_max_body_size 300m;
    location / {
      proxy_pass http://127.0.0.1:3080;
      proxy_http_version 1.1;
      proxy_set_header Host "$DSH_WEB_AUTHORITY";
      proxy_set_header X-Forwarded-Proto https;
      proxy_set_header X-DSH-Ingress-Key "$DSH_AUTH_PROXY_SECRET";
      proxy_set_header X-Forwarded-For \$remote_addr;
      proxy_set_header Forwarded "";
      proxy_set_header Upgrade \$http_upgrade;
      proxy_set_header Connection \$connection_upgrade;
      proxy_hide_header X-DSH-Ingress-Key;
      proxy_buffering off;
      proxy_request_buffering off;
      proxy_read_timeout 3600s;
      proxy_send_timeout 3600s;
    }
  }
}
EOF
# Stop both processes if the platform stops the container or either service exits.
web=''
gateway=''
shutdown() {
  trap - TERM INT EXIT
  if [[ -n "$gateway" ]]; then kill -TERM "$gateway" 2>/dev/null || true; fi
  if [[ -n "$web" ]]; then kill -TERM "$web" 2>/dev/null || true; fi
  wait || true
  rm -rf -- "$dir"
}
trap shutdown EXIT
trap 'exit 0' TERM INT
env -i PATH="$PATH" /usr/sbin/nginx -t -q -c "$dir/nginx.conf" -e stderr
dsh web --host 127.0.0.1 --port 3080 --no-open \
  --public-url "https://$DSH_WEB_AUTHORITY/" --trusted-host "$DSH_WEB_AUTHORITY" &
web=$!
# Keep the public port closed until the backend can accept requests.
until ( : </dev/tcp/127.0.0.1/3080 ) 2>/dev/null; do
  if ! kill -0 "$web" 2>/dev/null; then wait "$web"; exit 1; fi
  sleep 0.2
done
env -i PATH="$PATH" /usr/sbin/nginx -c "$dir/nginx.conf" -e stderr -g 'daemon off;' &
gateway=$!
wait -n "$web" "$gateway"
WEB_START
EXPOSE 8443
CMD ["/bin/bash", "/opt/dsh/entrypoint.sh"]
