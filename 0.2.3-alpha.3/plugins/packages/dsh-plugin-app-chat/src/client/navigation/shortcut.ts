type Modifier = 'control' | 'shift' | 'alt' | 'meta'
interface Command {
  id: string
  label: string
  binding: { code: string; secondCode?: string; modifiers: Modifier[] } | null
  issue: unknown
  conflicts: string[]
}
type Input = { type: 'reset' } | {
  type: 'keydown'
  gesture: Record<Modifier, boolean> & {
    code: string; secondCode?: string; repeat: boolean; composing: boolean; defaultPrevented: boolean
  }
  context: { modal: string | null; region: string }
  consume(): void
}

export interface Shortcuts {
  runtime: string
  catalog: { getSnapshot(): Command[] }
  observeFixedInput(listener: (input: Input) => void): () => void
}

export function newSessionShortcut(ctx: {
  shortcuts: Shortcuts
  locale: { bind(namespace: string): (key: string) => string }
}, input: Input): boolean {
  if (ctx.shortcuts.runtime !== 'web' || input.type !== 'keydown' || input.context.modal !== null
    || input.context.region === 'terminal') return false
  const g = input.gesture
  if (g.composing || g.defaultPrevented || g.repeat || g.secondCode) return false
  const labels = [ctx.locale.bind('sidebar')('session.new.label'), ctx.locale.bind('workspace')('actions.newSession')]
  const matches = ctx.shortcuts.catalog.getSnapshot().filter(row => labels.includes(row.label))
  if (matches.length !== 1) return false
  const { binding, issue, conflicts } = matches[0]
  if (!binding || binding.secondCode || issue || conflicts.length || binding.code !== g.code) return false
  return (['control', 'shift', 'alt', 'meta'] as const).every(key => g[key] === binding.modifiers.includes(key))
}
