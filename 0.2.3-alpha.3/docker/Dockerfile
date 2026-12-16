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

# Wrap local subagent setup and input in the enterprise execution service when it is mounted.
# The compatibility patch is tied to this release's official source and applies only in the build stage.
RUN <<'APPLY_SUBAGENT_COMPAT'
set -eu
test "$DSH_COMMIT" = '841f76d3c51966375ebed9b25512ebce4ac02079'
patch_path=$(mktemp)
trap 'rm -f "$patch_path"' EXIT
cat > "$patch_path" <<'PATCH'
--- a/packages/subagent/subagent/src/manager.ts
+++ b/packages/subagent/subagent/src/manager.ts
@@ -72,6 +72,21 @@
   readonly emitLifecycle: LifecycleEmitter
 }

+/** Optional host integration for deployment-owned execution bindings. */
+interface SubagentExecutionV1 {
+  readonly version: 1
+  setup(request: {
+    readonly child: Agent
+    readonly root: Agent
+    readonly parent: Agent | undefined
+    readonly cwd: string | undefined
+    readonly signal: AbortSignal
+  }, next: () => Promise<void>): Promise<void>
+  deliver(request: { readonly child: Agent; readonly root: Agent }, next: () => void): void
+}
+
+const subagentExecutionKey = 'platform.subagentExecution.v1'
+
 /** Inputs shared by fresh and resumed Activation materialization. */
 interface MaterializeBase {
   provider: string
@@ -832,8 +847,18 @@
     if (local.structured?.acceptsInput() === false) {
       throw new SubagentError('subagent is submitting or has submitted its structured result; the message was not accepted', 'INPUT_CLOSED')
     }
-    if (delivery === 'steer') local.handle.agent.steer(message)
-    else local.handle.agent.followup(message)
+    this.deliverBound(local.handle.agent, activation.root, message, delivery)
+  }
+
+  /** Keep any driver started by input admission in the receiver's binding. */
+  private deliverBound(agent: Agent, root: Agent, message: UserMessage, delivery: SubagentDelivery): void {
+    const deliver = (): void => {
+      if (delivery === 'steer') agent.steer(message)
+      else agent.followup(message)
+    }
+    const execution = this.ownerCtx.get(subagentExecutionKey) as SubagentExecutionV1 | undefined
+    if (execution?.version === 1) execution.deliver({ child: agent, root }, deliver)
+    else deliver()
   }

   /**
@@ -862,8 +887,7 @@
       }
       return
     }
-    if (delivery === 'steer') parent.steer(message)
-    else parent.followup(message)
+    this.deliverBound(parent, parent, message, delivery)
   }

   /**
@@ -1017,7 +1041,7 @@
     } else {
       const { create, childId } = inputs
       let structured: StructuredAttachment | undefined
-      const setup = async (childCtx: Context, child: Agent): Promise<void> => {
+      const compose = async (childCtx: Context, child: Agent): Promise<void> => {
         // Only fresh creation appends the descriptor and delegated policy after
         // the inherited marker; a cold resume replays those persisted events.
         if (inputs.composition.agentPreset !== undefined) {
@@ -1043,6 +1067,12 @@
             && child.inbox.nextTurn.length === 0,
           )
         }
+      }
+      const setup = (childCtx: Context, child: Agent): Promise<void> => {
+        const execution = this.ownerCtx.get(subagentExecutionKey) as SubagentExecutionV1 | undefined
+        const next = () => compose(childCtx, child)
+        if (execution?.version !== 1) return next()
+        return execution.setup({ child, root, parent: create?.parent, cwd: create?.cwd, signal: inputs.signal }, next)
       }
       const handle = create === undefined
         ? await this.ownerCtx.agents.resume({
PATCH
git apply --check "$patch_path"
git apply "$patch_path"
APPLY_SUBAGENT_COMPAT

RUN pnpm run build:official --scope artifacts --serial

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

RUN test "$(/opt/dsh/node_modules/.bin/dsh --version)" = "${DSH_TAG#dsh-v}" \
 && grep -Fq 'platform.subagentExecution.v1' /opt/dsh/node_modules/@deepseek-ai/dsh-subagent/lib/index.js \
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
 && apt-get install -y --no-install-recommends ca-certificates openssh-client tar libarchive13 \
      fontconfig fonts-noto-core fonts-noto-cjk fonts-noto-color-emoji fonts-noto-mono \
 && rm -rf /var/lib/apt/lists/* \
 && install -d -m 0700 -o node -g node /var/lib/dsh /home/node/.ssh

COPY --from=build /opt/pnpm/node_modules/ /opt/pnpm/node_modules/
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
ENV DSH_HOME=/var/lib/dsh HOME=/home/node NODE_ENV=production
ENV PATH=/opt/dsh/node_modules/.bin:/opt/pnpm/node_modules/.bin:${PATH}
USER node
EXPOSE 3080
CMD ["sh", "-ec", "exec dsh web --host \"$(dsh-web-address)\" --port 3080 --no-open"]
