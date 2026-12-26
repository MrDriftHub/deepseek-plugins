// Tokenize Chinese and Latin text independently of the configured vector service.
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' })
export function terms(text) {
  const tokens = []
  for (const { segment, isWordLike } of segmenter.segment(text.normalize('NFKC').toLowerCase())) {
    if (isWordLike) tokens.push(segment)
  }
  return tokens
}
function analyze(chunk) {
  const words = terms(chunk.text),
    counts = new Map()
  for (const word of words) counts.set(word, (counts.get(word) || 0) + 1)
  return { length: words.length, counts }
}
export function lexicalSearch(rows, query, limit, cache = new WeakMap()) {
  const queryTerms = new Set(terms(query))
  if (!queryTerms.size || !rows.length) return []
  let length = 0
  const frequencies = new Map()
  const entries = rows.map((row) => {
    let stats = cache.get(row.chunk)
    if (!stats) {
      stats = analyze(row.chunk)
      cache.set(row.chunk, stats)
    }
    const counts = new Map()
    for (const word of queryTerms) if (stats.counts.has(word)) counts.set(word, stats.counts.get(word))
    for (const word of counts.keys()) frequencies.set(word, (frequencies.get(word) || 0) + 1)
    length += stats.length
    return { row, counts, length: stats.length }
  })
  const mean = length / rows.length || 1
  return entries
    .filter((item) => item.counts.size)
    .map((item) => {
      let score = 0
      for (const [word, count] of item.counts) {
        const df = frequencies.get(word),
          idf = Math.log(1 + (rows.length - df + 0.5) / (df + 0.5))
        score += (idf * (count * 2.2)) / (count + 1.2 * (0.25 + (0.75 * item.length) / mean))
      }
      return { key: item.row.key, score }
    })
    .sort(compare)
    .slice(0, limit)
}
function compare(a, b) {
  return b.score - a.score || a.key.localeCompare(b.key)
}
export function fuse(rankings, limit, weights = rankings.map(() => 1)) {
  const scores = new Map()
  rankings.forEach((ranking, i) => {
    if (!weights[i]) return
    ranking.forEach(({ key }, index) => scores.set(key, (scores.get(key) || 0) + weights[i] / (61 + index)))
  })
  return [...scores]
    .map(([key, score]) => ({ key, score }))
    .sort(compare)
    .slice(0, limit)
}
