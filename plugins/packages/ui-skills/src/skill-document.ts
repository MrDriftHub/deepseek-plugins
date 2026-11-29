import { createHash } from 'node:crypto'
import { parse as parseYaml } from 'yaml'

/** Resolved surfaces on which a skill may be invoked. */
export interface SkillInvocation {
  readonly modelInvocable: boolean
  readonly userInvocable: boolean
}

/** One parsed `SKILL.md`: frontmatter fields plus the instruction body. */
export interface ParsedSkillDocument {
  readonly name: string
  readonly description: string
  readonly content: string
  readonly whenToUse?: string
  readonly metadata?: Readonly<Record<string, unknown>>
  readonly invocation: SkillInvocation
}

const FRONTMATTER = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/u
const decoder = new TextDecoder('utf-8', { fatal: true })

export function decodeInstruction(bytes: Uint8Array): string {
  return decoder.decode(bytes)
}

export function contentDigest(content: string): string {
  return createHash('sha256').update(content).digest('hex')
}

/** Accept the YAML boolean spellings the skill format documents, or reject the value. */
function booleanFlag(value: unknown, key: string, fallback: boolean): boolean {
  if (value === undefined) return fallback
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    if (/^(?:true|yes|on|1)$/iu.test(value)) return true
    if (/^(?:false|no|off|0)$/iu.test(value)) return false
  }
  throw new Error(`SKILL.md ${key} must be a boolean`)
}

function text(value: unknown, key: string, required: boolean): string | undefined {
  if (value === undefined) {
    if (required) throw new Error(`SKILL.md frontmatter requires ${key}`)
    return undefined
  }
  if (typeof value !== 'string' || !value.trim()) throw new Error(`SKILL.md ${key} must be a non-empty string`)
  return value.trim()
}

/**
 * Parse the `SKILL.md` format used by the official filesystem provider: YAML
 * frontmatter with required `name` and `description`, optional `whenToUse`,
 * `metadata`, `disable-model-invocation`, and `user-invocable`, followed by the
 * instruction body.
 */
export function parseSkillDocument(document: string): ParsedSkillDocument {
  const match = FRONTMATTER.exec(document)
  if (match === null) throw new Error('SKILL.md must begin with YAML frontmatter')
  let frontmatter: unknown
  try { frontmatter = parseYaml(match[1] ?? '') } catch { throw new Error('SKILL.md frontmatter is not valid YAML') }
  if (frontmatter === null || typeof frontmatter !== 'object' || Array.isArray(frontmatter)) throw new Error('SKILL.md frontmatter must be a mapping')
  const record = frontmatter as Record<string, unknown>
  const name = text(record.name, 'name', true)!
  const description = text(record.description, 'description', true)!
  const whenToUse = text(record.whenToUse, 'whenToUse', false)
  const metadata = record.metadata
  if (metadata !== undefined && (metadata === null || typeof metadata !== 'object' || Array.isArray(metadata))) throw new Error('SKILL.md metadata must be a mapping')
  return {
    name,
    description,
    content: document.slice(match[0].length),
    ...(whenToUse === undefined ? {} : { whenToUse }),
    ...(metadata === undefined ? {} : { metadata: metadata as Readonly<Record<string, unknown>> }),
    invocation: {
      modelInvocable: booleanFlag(record['disable-model-invocation'], 'disable-model-invocation', false) === false,
      userInvocable: booleanFlag(record['user-invocable'], 'user-invocable', true),
    },
  }
}
