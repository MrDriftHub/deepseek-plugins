# Upstream

The Models UI under src/client is adapted from DeepSeek Harness 0.2.2-rc.1,
official commit fcc0ad462172522aaf5c93a7b2e01f6b9f0b0159, package
@deepseek-ai/dsh-client-ui-settings-models. The MIT license is retained.

The independent bundle shares the original provider editors and model controls
between startup and global Settings. Configuration operations use the official
LLM provider schemas and adapters; the shared configuration is stored by the
configuration framework, and real credentials remain on the server.
