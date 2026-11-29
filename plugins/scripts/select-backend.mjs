/**
 * Choose a storage backend from the environment.
 *
 * `selectBackend.toString()` is serialized into the bundled Cordis patch, so the
 * function must stay self-contained: no imports, no closure over module state,
 * no optional-call syntax that older resolvers could reject.
 *
 * Rules, in order:
 * 1. An explicit `<selector>` wins. It must be `local` or one of the providers
 *    in `connectionVariables`; anything else is a configuration error.
 * 2. Without an explicit selector, a single provider whose own variable is set
 *    wins. Two providers configured at once is ambiguous and therefore an error.
 * 3. Nothing configured means `local`.
 */
export function selectBackend(selector, connectionVariables) {
  const explicit = process.env[selector]?.trim().toLowerCase()
  if (explicit) {
    if (explicit === 'local' || Object.hasOwn(connectionVariables, explicit)) return explicit
    throw new Error(`Invalid ${selector}. Use local or one of: ${Object.keys(connectionVariables).join(', ')}.`)
  }
  const configured = Object.keys(connectionVariables).filter(backend => process.env[connectionVariables[backend]]?.trim())
  if (configured.length > 1) throw new Error(`Set ${selector} to select one of the configured providers: ${configured.join(', ')}.`)
  return configured[0] ?? 'local'
}
