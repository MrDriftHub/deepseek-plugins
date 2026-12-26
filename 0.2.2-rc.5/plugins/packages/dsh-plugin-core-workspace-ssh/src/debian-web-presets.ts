/** Bind the official Web preset tools to the Debian account execution target. */
import { createRequire } from 'node:module'
import type { Context } from '@deepseek-ai/cordis'
import { composeEntries, loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'

type Entry = ReturnType<typeof composeEntries>[number]
type ShellRow = readonly [id: string, packageName: string, disabled: boolean]

interface PresetDefinition {
  readonly id: string
  readonly plugins: readonly Entry[]
}

interface PresetRegistry {
  register(definition: PresetDefinition): Promise<() => Promise<void>>
}

const commandTools: readonly ShellRow[] = [
  ['tool-bash', '@deepseek-ai/dsh-tool-bash', false],
  ['tool-pwsh', '@deepseek-ai/dsh-tool-pwsh', true],
]
const presetShells: Record<string, readonly ShellRow[]> = {
  standard: commandTools,
  ptc: commandTools,
  minimal: [
    ['terminal-bash', '@deepseek-ai/dsh-terminal-bash', false],
    ['terminal-pwsh', '@deepseek-ai/dsh-terminal-bash', true],
    ['persistent-bash', '@deepseek-ai/dsh-tool-bash-persistent', false],
    ['persistent-pwsh', '@deepseek-ai/dsh-tool-pwsh-persistent', true],
  ],
}

function selectDebianShell(rows: readonly Entry[], remaining: Map<string, ShellRow>): Entry[] {
  return rows.map(row => {
    if (row.group === true && Array.isArray(row.config)) {
      return { ...row, config: selectDebianShell(row.config, remaining) }
    }
    const shell = remaining.get(row.id)
    if (shell === undefined) return row
    const [id, packageName, disabled] = shell
    if (row.name !== packageName) throw new Error(`Unexpected official Web shell row: ${id}`)
    remaining.delete(id)
    return { ...row, disabled }
  })
}

/** Read the version-matched official definitions without modifying their shipped patch files. */
export function loadDebianWebPresets(installAnchor: string): PresetDefinition[] {
  const installed = createRequire(installAnchor)
  return Object.entries(presetShells).map(([id, shells]) => {
    const path = installed.resolve(`@deepseek-ai/dsh-web-app/presets/${id}.patch.yml`)
    const rows = composeEntries([loadOverlayPatches('dsh', path)])
    const preset = rows.find(row => row.id === `preset-${id}` && row.name === '@deepseek-ai/dsh-agent-preset')
    const config = preset?.config as PresetDefinition | undefined
    if (config?.id !== id || !Array.isArray(config.plugins)) throw new Error(`Official Web preset is unavailable: ${id}`)
    const remaining = new Map(shells.map(shell => [shell[0], shell] as const))
    const plugins = selectDebianShell(config.plugins, remaining)
    if (remaining.size > 0) throw new Error(`Official Web preset ${id} lacks shell rows: ${[...remaining.keys()].join(', ')}`)
    return { ...config, plugins }
  })
}

export const name = 'account-debian-web-presets'
export const inject = ['profileContext', 'agentPresets']

export async function apply(ctx: Context): Promise<void> {
  const registry = ctx.get('agentPresets') as PresetRegistry
  const presets = loadDebianWebPresets(ctx.profileContext.installAnchor)
  for (const preset of presets) {
    const unregister = await registry.register(preset)
    ctx.effect(() => unregister)
  }
}
