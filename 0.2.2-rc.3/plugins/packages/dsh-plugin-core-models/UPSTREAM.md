# Upstream

The Models UI under src/client is adapted from DeepSeek Harness 0.2.2-rc.1,
official commit fcc0ad462172522aaf5c93a7b2e01f6b9f0b0159, package
@deepseek-ai/dsh-client-ui-settings-models. The MIT license is retained.

The published package targets the Web release declared by `engines.dsh` in
`package.json`. Keep the provenance commit above when comparing adapted
components with upstream. The sidebar editor shares the official model schemas
and adapters. The central service persists shared configuration and credential
references in the configured persistence backend. Only the Host reads secrets.

See [the model settings guide](README.md) for account permissions and save-time
validation.

The sidebar, table and dialogs use local registration and the public Web primitives.
The input inventory in `src/client/UPSTREAM.json` records the current destinations
of retained sources. Entries marked `included: false` describe upstream files
superseded by the local registration or unused onboarding code.
