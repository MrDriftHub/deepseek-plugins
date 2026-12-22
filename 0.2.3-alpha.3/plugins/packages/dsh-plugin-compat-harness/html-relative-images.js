/** Cordis owns the lifetime of this listener when the patch is toggled. */
export function apply(ctx) {
  ctx.on('harness-patches/collect-v1', enabled => enabled.push('html-relative-images'))
}
