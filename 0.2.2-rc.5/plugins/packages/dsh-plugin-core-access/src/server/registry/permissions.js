import { z } from 'zod'

const segment = z.string().regex(/^[a-z][a-z0-9-]{0,62}$/)
const label = z.string().trim().min(1).max(80).regex(/^[^\p{Cc}]+$/u)
const root = z.strictObject({ id: segment, label, children: z.array(z.unknown()).min(1) })
const node = root.extend({ deploymentOnly: z.literal(true).optional(), type: z.enum(['page', 'action']), children: root.shape.children.optional() })

// A registration is atomic. Only the owner of the returned disposer can remove it.
export function catalog(changed) {
  const trees = new Map()
  const parents = new Map()
  const fixed = new Set()
  function register(input) {
    const tree = root.parse(input)
    if (trees.has(tree.id)) throw new Error('Duplicate permission namespace: ' + tree.id)
    const entries = new Map()
    function visit(value, prefix, depth, locked = false) {
      if (depth > 8 || entries.size >= 1024) throw new Error('Permission tree exceeds limits')
      const item = node.parse(value)
      const key = prefix + '.' + item.id
      if (entries.has(key)) throw new Error('Duplicate permission: ' + key)
      entries.set(key, depth === 1 ? undefined : prefix)
      const restricted = locked || item.deploymentOnly === true
      return { key, label: item.label, type: item.type, ...(restricted && { deploymentOnly: true }),
        children: (item.children ?? []).map(child => visit(child, key, depth + 1, restricted)) }
    }
    const children = tree.children.map(item => visit(item, tree.id, 1))
    const contribution = { key: tree.id, label: tree.label, children }
    function protect(nodes) {
      for (const item of nodes) {
        if (item.deploymentOnly) fixed.add(item.key)
        protect(item.children)
      }
    }
    protect(children)
    trees.set(tree.id, contribution)
    for (const [key, parent] of entries) parents.set(key, parent)
    changed()
    return () => {
      if (trees.get(tree.id) !== contribution) return
      trees.delete(tree.id)
      for (const key of entries.keys()) { parents.delete(key); fixed.delete(key) }
      changed()
    }
  }
  function includes(grants, key) {
    if (fixed.has(key) || !parents.has(key)) return false
    for (let current = key; current; current = parents.get(current)) if (!grants.has(current)) return false
    return true
  }
  return {
    registry: Object.freeze({ register }),
    fixed: key => fixed.has(key),
    list: () => structuredClone([...trees.values()]),
    valid: keys => {
      const grants = new Set(keys)
      return keys.every(key => includes(grants, key))
    },
    effective: grants => [...parents.keys()].filter(key => !grants || includes(grants, key)),
  }
}
