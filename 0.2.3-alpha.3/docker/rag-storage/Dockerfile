ARG BASE_IMAGE=deepseek-harness:0.2.3-alpha.3
FROM ${BASE_IMAGE}
COPY server.mjs /opt/dsh-rag/server.mjs
COPY home-guard.pl /opt/dsh-rag/home-guard.pl
USER 0:0
ENTRYPOINT ["node", "/opt/dsh-rag/server.mjs"]
