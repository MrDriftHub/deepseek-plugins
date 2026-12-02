# Upstream

The Models UI under src/client is adapted from DeepSeek Harness 0.2.2-rc.1,
official commit fcc0ad462172522aaf5c93a7b2e01f6b9f0b0159, package
@deepseek-ai/dsh-client-ui-settings-models. The MIT license is retained.

The published package targets the Web release declared by `engines.dsh` in
`package.json`. Keep the provenance commit above when comparing adapted
components with upstream. The Web settings UI shares the official model schemas
and adapters. The central service persists shared configuration and credential
references in the configured persistence backend. Only the Host reads secrets.

See [the model settings guide](README.md) for account permissions and save-time
validation.
