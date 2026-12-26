type Point = { x: number; y: number; value: number; modes: number[]; latest: boolean }
type Candidate = { point: Point; priority: number; below: boolean }

// Keep each continuous run separate, including its fill. An untested day has no value.
export function trendLayout(series: (number | null)[][], min: number, width: number, height: number) {
  const markers = new Map<string, Point>()
  const candidates: Candidate[] = []
  const lines = series.map((row, mode) => {
    const step = width / row.length
    const runs: Point[][] = []
    row.forEach((value, day) => {
      if (value == null) return
      const key = day + '/' + value
      let p = markers.get(key)
      if (!p) {
        p = { value, x: (day + .5) * step, y: height * (100 - value) / (100 - min), modes: [], latest: false }
        markers.set(key, p)
      }
      p.modes.push(mode)
      if (row[day - 1] == null) runs.push([])
      runs[runs.length - 1].push(p)
    })

    let stroke = '', area = ''
    for (const run of runs) {
      const first = run[0], last = run[run.length - 1]
      let path = 'M' + first.x + ' ' + first.y
      run.forEach((p, i) => {
        const prev = run[i - 1], next = run[i + 1]
        // Horizontal handles keep the curve inside the observed range, even at 0% and 100%.
        if (prev) path += ' C' + (prev.x + step * .4) + ' ' + prev.y + ' ' +
          (p.x - step * .4) + ' ' + p.y + ' ' + p.x + ' ' + p.y
        if (!next && run === runs[runs.length - 1]) p.latest = true
        const trough = prev && next && p.y > prev.y && p.y > next.y
        const peak = prev && next && p.y < prev.y && p.y < next.y
        if (!prev || !next || peak || trough) {
          const priority = p.latest ? 0 : p === runs[0][0] ? 1 : 2
          candidates.push({ point: p, priority, below: !!trough })
        }
      })
      if (run.length > 1) {
        stroke += path
        area += path + ' V' + height + ' H' + first.x + ' Z'
      }
    }
    return { stroke, area }
  })

  // Reserve the latest values first. Only annotate other extrema if there is room.
  const points = [...markers.values()]
  const labels: Point[] = []
  for (const { point: p, below } of candidates.sort((a,b) => a.priority - b.priority || b.point.x - a.point.x)) {
    const x = Math.max(26, Math.min(width - 26, p.x))
    if (labels.some(l => Math.abs(l.x - x) < Math.max(68, width / 6) && l.modes.some(m => p.modes.includes(m)))) continue
    for (const dy of below ? [17, -17] : [-17, 17]) {
      const y = p.y + dy
      if (y > height - 6 || y < -18) continue
      if (labels.some(l => Math.abs(l.x - x) < 62 && Math.abs(l.y - y) < 20)) continue
      if (points.some(q => Math.abs(q.x - x) < 32 && Math.abs(q.y - y) < 13)) continue
      labels.push({ ...p, x, y })
      break
    }
  }
  return { lines, points, labels }
}
