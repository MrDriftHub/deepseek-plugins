export function searchPattern(query) {
  const parts = query
    .trim()
    .split(/[\s，。？！、,.?!]+/)
    .filter(Boolean)
  const words = Array.from(
    new Set(
      parts.flatMap((s) =>
        s.length > 4 && /[\u3400-\u9fff]/.test(s)
          ? [s, ...Array.from({ length: s.length - 1 }, (_, i) => s.slice(i, i + 2))]
          : [s],
      ),
    ),
  ).sort((a, b) => b.length - a.length)
  if (!words.length) return null
  const escaped = words.map((w) => w.replace(/[.*+?^$(){ }|[\]\\]/g, '\\$&'))
  return new RegExp('(' + escaped.join('|') + ')', 'ig')
}

// Return offsets in the rendered text even when the parser and viewer space lines differently.
function hitOffset(text, hit) {
  const needle = hit.replace(/\s/g, '')
  if (!needle) return -1
  const index = text.replace(/\s/g, '').indexOf(needle)
  if (index < 0) return -1
  for (let i = 0, count = 0; i < text.length; i++) {
    if (!/\s/.test(text[i]) && count++ === index) return i
  }
  return -1
}

function mapMatches(parts, pattern, hit, visit) {
  const text = parts.join('')
  const target = hitOffset(text, hit)
  const matches = text.matchAll(pattern)
  let match = matches.next().value, start = 0
  for (let i = 0; i < parts.length; i++) {
    const end = start + parts[i].length, ranges = []
    while (match && match.index < end) {
      const stop = match.index + match[0].length
      ranges.push([Math.max(0, match.index - start), Math.min(end, stop) - start])
      if (stop > end) break
      match = matches.next().value
    }
    visit(i, ranges, target >= start && target < end ? target - start : -1)
    start = end
  }
}

export function highlightArticle(article, pattern, hit) {
  const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT)
  const nodes = []
  while (walker.nextNode()) nodes.push(walker.currentNode)
  let target, first
  mapMatches(nodes.map(node => node.data), pattern, hit, (i, ranges, at) => {
    const node = nodes[i], text = node.data, fragment = document.createDocumentFragment()
    if (!ranges.length && at < 0) return
    let cursor = 0
    function append(start, end, mark) {
      if (start === end) return
      const part = document.createTextNode(text.slice(start, end))
      if (at >= start && at < end) {
        target = document.createRange()
        target.setStart(part, at - start)
        target.setEnd(part, at - start + 1)
      }
      if (mark) {
        const element = document.createElement('mark')
        element.append(part)
        fragment.append(element)
        first ??= element
      } else fragment.append(part)
    }
    for (const [start, end] of ranges) {
      append(cursor, start, false)
      append(start, end, true)
      cursor = end
    }
    append(cursor, text.length, false)
    node.replaceWith(fragment)
  })
  const rect = (target || first)?.getBoundingClientRect()
  if (rect) {
    const main = article.closest('main')
    main.scrollTop += rect.top - main.getBoundingClientRect().top - main.clientHeight / 3
  }
}

export function paintMatches(canvas, items, viewport, ratio, pattern, hit) {
  const runs = items.filter(item => item.str)
  const ctx = canvas.getContext('2d')
  let target, first
  ctx.save()
  ctx.scale(ratio, ratio)
  ctx.globalCompositeOperation = 'multiply'
  ctx.fillStyle = '#ffe9a0'
  mapMatches(runs.map(item => item.str), pattern, hit, (i, ranges, at) => {
    const item = runs[i], [a,b,,,x,y] = item.transform
    const [px, py] = viewport.convertToViewportPoint(x,y)
    if (at >= 0) target = py
    if (!ranges.length) return
    first ??= py
    const [ex, ey] = viewport.convertToViewportPoint(x+a,y+b)
    ctx.save()
    ctx.translate(px, py)
    ctx.rotate(Math.atan2(ey-py,ex-px))
    const unit = item.width * viewport.scale / item.str.length
    const height = item.height * viewport.scale
    for (const [from,to] of ranges) ctx.fillRect(from*unit, -height*.85, (to-from)*unit, height)
    ctx.restore()
  })
  ctx.restore()
  return target ?? first ?? 0
}
