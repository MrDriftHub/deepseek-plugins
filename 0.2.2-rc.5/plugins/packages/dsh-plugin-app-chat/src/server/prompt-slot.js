// Only section definitions cross this boundary. Callers never receive an Agent or tool access.
export function createPromptSlot() {
  let resolve
  const empty = Object.freeze([])
  const slot = Object.freeze({
    register(provider) {
      if (resolve || typeof provider !== 'function') throw Error('Invalid or duplicate chat.prompt provider')
      resolve = provider
      return () => { if (resolve === provider) resolve = undefined }
    },
  })
  return { slot, current: () => resolve?.() ?? empty }
}
