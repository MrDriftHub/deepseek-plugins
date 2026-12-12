import { readFileSync } from 'node:fs'

export const inject = ['webServer']

export function apply(ctx) {
  const css = readFileSync(new URL('./lib/style-compat.css', import.meta.url), 'utf8')
  const script = readFileSync(new URL('./lib/style-compat.js', import.meta.url), 'utf8')
  if (/<\/style/i.test(css) || /<\/script/i.test(script)) throw new Error('Invalid inline style compatibility assets')

  ctx.on('webserver/index-inject', table => {
    table.push({ kind: 'style', text: css }, { kind: 'script', placement: 'head', text: script })
  })
}
