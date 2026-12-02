/** One page bootstrap snapshot from the enabled Cordis patch entries. */
export function apply(ctx) {
  ctx.on('webserver/index-inject', table => {
    const enabled = []
    ctx.emit('harness-patches/collect-v1', enabled)
    table.push({ kind: 'global', name: '__DSH_HARNESS_PATCHES_V1__', value: enabled })
  })
}
