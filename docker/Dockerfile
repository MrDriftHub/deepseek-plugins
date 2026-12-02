# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim

WORKDIR /opt/dsh

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates openssh-client tar \
 && apt-get install -y --install-recommends fontconfig fonts-noto \
 && rm -rf /var/lib/apt/lists/* \
 && install -d -m 0700 -o node -g node /var/lib/dsh /home/node/.ssh

ARG NPM_REGISTRY=https://registry.npmjs.org
RUN npm install --registry "$NPM_REGISTRY" --omit=dev --no-save --no-package-lock \
      @deepseek-ai/dsh@0.2.2-rc.3 pnpm@11.28.5 \
 && npm cache clean --force

ENV DSH_HOME=/var/lib/dsh HOME=/home/node NODE_ENV=production
ENV PATH=/opt/dsh/node_modules/.bin:$PATH
USER node
EXPOSE 3080
CMD ["sh", "-ec", "exec dsh web --host \"$(hostname -i)\" --port 3080 --no-open"]
