/**
 * Input normalization for every supported data shape (spec §4), plus sorting,
 * TopN aggregation and empty-data detection.
 */

const MAX_CATEGORIES = 100
const MAX_SERIES = 10
const MAX_PANELS = 6
const MAX_GROUPS = 20
const MAX_LINKS = 200
const MAX_TREE_NODES = 400
const MAX_TREE_DEPTH = 6

/** Invalid caller arguments; carries the field path and the BAD_ARGS code. */
export class ArgError extends Error {
  /**
   * @param {string} field - argument path such as "data.series[0].data".
   * @param {string} message - what is wrong, in Chinese.
   */
  constructor(field, message) {
    super(`${field}: ${message}`)
    this.name = 'ArgError'
    this.code = 'BAD_ARGS'
    this.field = field
  }
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

function assertObject(value, field) {
  if (!isObject(value)) throw new ArgError(field, '必须是对象')
  return value
}

function toText(value, field) {
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  throw new ArgError(field, `必须是字符串，收到 ${JSON.stringify(value)}`)
}

function toNumber(value, field, { allowNull = false, nonNegative = false } = {}) {
  let result
  if (value === null || value === undefined) {
    if (allowNull) return null
    throw new ArgError(field, '不能为空')
  }
  if (typeof value === 'number' && Number.isFinite(value)) result = value
  else if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) result = Number(value)
  else throw new ArgError(field, `必须是数字，收到 ${JSON.stringify(value)}`)
  if (nonNegative && result < 0) throw new ArgError(field, `必须是非负数，收到 ${result}`)
  return result
}

function numberList(value, field, options = {}) {
  if (!Array.isArray(value)) throw new ArgError(field, '必须是数组')
  return value.map((entry, index) => toNumber(entry, `${field}[${index}]`, options))
}

function textList(value, field) {
  if (!Array.isArray(value)) throw new ArgError(field, '必须是数组')
  return value.map((entry, index) => toText(entry, `${field}[${index}]`))
}

function assertCount(length, max, field) {
  if (length > max) throw new ArgError(field, `最多 ${max} 项，收到 ${length}`)
}

/** Sort categories and fold the tail into "其他". */
export function applySortTopN(cartesian, { sort = 'none', topN } = {}) {
  const { categories, series } = cartesian
  const measure = categories.map((_, index) => series.reduce(
    (sum, entry) => sum + (Number.isFinite(entry.data[index]) ? entry.data[index] : 0), 0))
  let order = categories.map((_, index) => index)
  if (sort === 'asc' || sort === 'desc') {
    order.sort((a, b) => (sort === 'asc' ? measure[a] - measure[b] : measure[b] - measure[a]) || a - b)
  }
  let otherIndex = -1
  let kept = order
  if (topN !== undefined && topN > 0 && topN < order.length) {
    kept = order.slice(0, topN)
    const rest = order.slice(topN)
    const restValues = series.map((entry) => rest.reduce(
      (sum, index) => sum + (Number.isFinite(entry.data[index]) ? entry.data[index] : 0), 0))
    const nextCategories = kept.map((index) => categories[index])
    const nextSeries = series.map((entry) => ({ name: entry.name, data: kept.map((index) => entry.data[index]) }))
    nextCategories.push('其他')
    for (let index = 0; index < nextSeries.length; index += 1) nextSeries[index].data.push(restValues[index])
    otherIndex = nextCategories.length - 1
    return { categories: nextCategories, series: nextSeries, otherIndex }
  }
  return {
    categories: kept.map((index) => categories[index]),
    series: series.map((entry) => ({ name: entry.name, data: kept.map((index) => entry.data[index]) })),
    otherIndex,
  }
}

/** Whether a cartesian table has nothing worth drawing. */
function cartesianEmpty(cartesian) {
  if (cartesian.categories.length === 0) return true
  const values = cartesian.series.flatMap((entry) => entry.data)
  if (values.every((value) => value === null || value === 0)) return true
  return values.every((value) => value === null)
}

/** Read categories + series from wide, single or long input. */
export function readCartesian(data) {
  assertObject(data, 'data')
  let categories
  let series
  if (Array.isArray(data.categories) && Array.isArray(data.series)) {
    categories = textList(data.categories, 'data.categories')
    series = readSeries(data.series, categories.length)
  } else if (Array.isArray(data.labels) && Array.isArray(data.values)) {
    categories = textList(data.labels, 'data.labels')
    series = [{
      name: typeof data.name === 'string' && data.name !== '' ? data.name : '数值',
      data: numberList(data.values, 'data.values', { allowNull: true }),
    }]
  } else if (Array.isArray(data.rows)) {
    ({ categories, series } = pivotRows(data.rows))
  } else {
    throw new ArgError('data', '需要 {categories,series} 或 {labels,values} 或 {rows} 之一')
  }
  assertCount(categories.length, MAX_CATEGORIES, 'data 类别数')
  assertCount(series.length, MAX_SERIES, 'data.series')
  if (series.length === 0) throw new ArgError('data.series', '不能为空')
  const width = categories.length
  for (const [index, entry] of series.entries()) {
    if (entry.data.length !== width) {
      throw new ArgError(`data.series[${index}].data`, `长度必须等于类别数 ${width}，收到 ${entry.data.length}`)
    }
  }
  // Spec §8: a table with no category, or every value null/zero, becomes the neutral empty state.
  const empty = width === 0 || series.every((entry) => entry.data.every((value) => value === null || value === 0))
  return { categories, series, empty }
}

function readSeries(list, width) {
  assertCount(list.length, MAX_SERIES, 'data.series')
  return list.map((entry, index) => {
    assertObject(entry, `data.series[${index}]`)
    if (!Array.isArray(entry.data)) throw new ArgError(`data.series[${index}].data`, '必须是数组')
    if (entry.data.length !== width) {
      throw new ArgError(`data.series[${index}].data`, `长度必须等于类别数 ${width}，收到 ${entry.data.length}`)
    }
    return {
      name: entry.name === undefined ? `序列${index + 1}` : toText(entry.name, `data.series[${index}].name`),
      data: entry.data.map((value, cursor) => toNumber(value, `data.series[${index}].data[${cursor}]`, { allowNull: true })),
    }
  })
}

function pivotRows(rows) {
  if (rows.length === 0) return { categories: [], series: [] }
  const categoryIndex = new Map()
  const seriesIndex = new Map()
  const categories = []
  const seriesNames = []
  const cells = []
  for (const [index, row] of rows.entries()) {
    assertObject(row, `data.rows[${index}]`)
    const category = toText(row.category ?? row.label ?? row.name, `data.rows[${index}].category`)
    const seriesName = row.series === undefined || row.series === null ? '' : toText(row.series, `data.rows[${index}].series`)
    const value = toNumber(row.value, `data.rows[${index}].value`, { allowNull: true })
    if (!categoryIndex.has(category)) {
      categoryIndex.set(category, categories.length)
      categories.push(category)
      cells.push([])
    }
    if (!seriesIndex.has(seriesName)) {
      seriesIndex.set(seriesName, seriesNames.length)
      seriesNames.push(seriesName)
      for (const rowCells of cells) rowCells.push(0)
    }
    cells[categoryIndex.get(category)][seriesIndex.get(seriesName)] = value
  }
  const series = seriesNames.map((name, index) => ({
    name: name === '' ? '数值' : name,
    data: cells.map((rowCells) => rowCells[index] ?? 0),
  }))
  return { categories, series }
}

/** Read one slice list (pie, donut, rose, funnel). */
export function readItems(data) {
  assertObject(data, 'data')
  let items
  if (Array.isArray(data.items)) {
    items = data.items.map((entry, index) => {
      assertObject(entry, `data.items[${index}]`)
      return {
        name: toText(entry.name, `data.items[${index}].name`),
        value: toNumber(entry.value, `data.items[${index}].value`, { nonNegative: true }),
      }
    })
  } else if (Array.isArray(data.labels) && Array.isArray(data.values)) {
    const labels = textList(data.labels, 'data.labels')
    const values = numberList(data.values, 'data.values', { nonNegative: true })
    if (labels.length !== values.length) throw new ArgError('data.values', `长度必须等于 data.labels 的 ${labels.length}`)
    items = labels.map((name, index) => ({ name, value: values[index] }))
  } else if (Array.isArray(data.rows)) {
    items = data.rows.map((row, index) => {
      assertObject(row, `data.rows[${index}]`)
      return {
        name: toText(row.category ?? row.label ?? row.name, `data.rows[${index}].category`),
        value: toNumber(row.value, `data.rows[${index}].value`, { nonNegative: true }),
      }
    })
  } else {
    throw new ArgError('data', '需要 {labels,values} 或 {items} 或 {rows} 之一')
  }
  assertCount(items.length, MAX_CATEGORIES, 'data 扇区数')
  return { items, empty: items.length === 0 || items.every((item) => item.value === 0) }
}

/** Read a heatmap / correlation matrix. */
export function readMatrix(data) {
  assertObject(data, 'data')
  if (!Array.isArray(data.matrix)) throw new ArgError('data.matrix', '必须是二维数字数组')
  const matrix = data.matrix.map((row, index) => numberList(row, `data.matrix[${index}]`))
  const width = matrix[0]?.length ?? 0
  if (matrix.some((row) => row.length !== width)) throw new ArgError('data.matrix', '每行列数必须一致')
  const xLabels = Array.isArray(data.xLabels)
    ? textList(data.xLabels, 'data.xLabels')
    : Array.from({ length: width }, (_, index) => `列${index + 1}`)
  const yLabels = Array.isArray(data.yLabels)
    ? textList(data.yLabels, 'data.yLabels')
    : matrix.map((_, index) => `行${index + 1}`)
  if (xLabels.length !== width) throw new ArgError('data.xLabels', `长度必须等于列数 ${width}`)
  if (yLabels.length !== matrix.length) throw new ArgError('data.yLabels', `长度必须等于行数 ${matrix.length}`)
  assertCount(xLabels.length, MAX_CATEGORIES, 'data.xLabels')
  assertCount(yLabels.length, MAX_CATEGORIES, 'data.yLabels')
  return { matrix, xLabels, yLabels, empty: matrix.length === 0 || matrix.every((row) => row.every((value) => value === 0)) }
}

/** Read a hierarchy for treemap, sunburst and tree. */
export function readTree(data) {
  assertObject(data, 'data')
  const root = data.tree
  assertObject(root, 'data.tree')
  let count = 0
  const walk = (node, depth, field) => {
    assertObject(node, field)
    count += 1
    if (count > MAX_TREE_NODES) throw new ArgError(field, `节点数超过上限 ${MAX_TREE_NODES}`)
    if (depth > MAX_TREE_DEPTH) throw new ArgError(field, `层级超过上限 ${MAX_TREE_DEPTH}`)
    const next = { name: toText(node.name, `${field}.name`) }
    if (node.value !== undefined) next.value = toNumber(node.value, `${field}.value`, { nonNegative: true })
    if (node.children !== undefined) {
      if (!Array.isArray(node.children)) throw new ArgError(`${field}.children`, '必须是数组')
      next.children = node.children.map((child, index) => walk(child, depth + 1, `${field}.children[${index}]`))
    }
    return next
  }
  const tree = walk(root, 0, 'data.tree')
  return { tree, empty: !tree.children || tree.children.length === 0 }
}

/** Read nodes + links for sankey and graph. */
export function readLinks(data) {
  assertObject(data, 'data')
  if (!Array.isArray(data.nodes)) throw new ArgError('data.nodes', '必须是数组')
  if (!Array.isArray(data.links)) throw new ArgError('data.links', '必须是数组')
  const nodes = data.nodes.map((entry, index) => ({
    name: toText(isObject(entry) ? entry.name : entry, `data.nodes[${index}]${isObject(entry) ? '.name' : ''}`),
  }))
  assertCount(nodes.length, MAX_CATEGORIES, 'data.nodes')
  assertCount(data.links.length, MAX_LINKS, 'data.links')
  const known = new Set(nodes.map((node) => node.name))
  const links = data.links.map((entry, index) => {
    assertObject(entry, `data.links[${index}]`)
    const source = toText(entry.source, `data.links[${index}].source`)
    const target = toText(entry.target, `data.links[${index}].target`)
    if (!known.has(source)) throw new ArgError(`data.links[${index}].source`, `引用了未知节点 ${source}`)
    if (!known.has(target)) throw new ArgError(`data.links[${index}].target`, `引用了未知节点 ${target}`)
    return { source, target, value: toNumber(entry.value, `data.links[${index}].value`, { nonNegative: true }) }
  })
  return { nodes, links, empty: links.length === 0 }
}

/** Read OHLC bars. */
export function readOHLC(data) {
  assertObject(data, 'data')
  if (!Array.isArray(data.ohlcv)) throw new ArgError('data.ohlcv', '必须是 [open,close,low,high] 数组的数组')
  if (!Array.isArray(data.times)) throw new ArgError('data.times', 'K 线需要 data.times 时间标签数组')
  if (data.ohlcv.length !== data.times.length) {
    throw new ArgError('data.times', `长度必须等于 data.ohlcv 的 ${data.ohlcv.length}`)
  }
  assertCount(data.ohlcv.length, MAX_CATEGORIES, 'data.ohlcv')
  const ohlcv = data.ohlcv.map((row, index) => {
    if (!Array.isArray(row) || row.length !== 4) throw new ArgError(`data.ohlcv[${index}]`, '必须是 4 个数字 [open,close,low,high]')
    const numbers = row.map((value, cursor) => toNumber(value, `data.ohlcv[${index}][${cursor}]`))
    if (numbers[2] > Math.min(numbers[0], numbers[1]) || numbers[3] < Math.max(numbers[0], numbers[1])) {
      throw new ArgError(`data.ohlcv[${index}]`, 'low 必须不大于 open/close，high 必须不小于 open/close')
    }
    return numbers
  })
  return { ohlcv, times: textList(data.times, 'data.times'), empty: ohlcv.length === 0 }
}

/** Read x/y points for scatter, bubble, geo scatter. */
export function readPoints(data, { requireSize = false } = {}) {
  assertObject(data, 'data')
  if (!Array.isArray(data.points)) throw new ArgError('data.points', '必须是数组')
  assertCount(data.points.length, 2000, 'data.points')
  const points = data.points.map((entry, index) => {
    assertObject(entry, `data.points[${index}]`)
    const point = {
      x: entry.x,
      y: toNumber(entry.y, `data.points[${index}].y`),
    }
    if (typeof point.x === 'number') {
      if (!Number.isFinite(point.x)) throw new ArgError(`data.points[${index}].x`, '必须是有限数字')
    } else if (typeof point.x === 'string') {
      point.x = toText(point.x, `data.points[${index}].x`)
    } else {
      throw new ArgError(`data.points[${index}].x`, '必须是数字或字符串')
    }
    if (entry.size !== undefined) point.size = toNumber(entry.size, `data.points[${index}].size`, { nonNegative: true })
    else if (requireSize) throw new ArgError(`data.points[${index}].size`, '气泡图必须提供 size')
    if (entry.group !== undefined) point.group = toText(entry.group, `data.points[${index}].group`)
    if (entry.lng !== undefined) point.lng = toNumber(entry.lng, `data.points[${index}].lng`)
    if (entry.lat !== undefined) point.lat = toNumber(entry.lat, `data.points[${index}].lat`)
    return point
  })
  return { points, empty: points.length === 0 }
}

/** Read raw samples per boxplot group. */
export function readGroups(data) {
  assertObject(data, 'data')
  if (!Array.isArray(data.groups)) throw new ArgError('data.groups', '必须是 [{name, values}] 数组')
  assertCount(data.groups.length, MAX_GROUPS, 'data.groups')
  const groups = data.groups.map((entry, index) => {
    assertObject(entry, `data.groups[${index}]`)
    const values = numberList(entry.values, `data.groups[${index}].values`)
    if (values.length === 0) throw new ArgError(`data.groups[${index}].values`, '不能为空')
    return { name: toText(entry.name, `data.groups[${index}].name`), values }
  })
  return { groups, empty: groups.length === 0 }
}

/** Read raw numeric samples for histogram and gauge. */
export function readSamples(data) {
  assertObject(data, 'data')
  const list = data.values ?? data.samples
  if (!Array.isArray(list)) throw new ArgError('data.values', '直方图需要 data.values 原始数值数组')
  const values = numberList(list, 'data.values')
  return { values, empty: values.length === 0 }
}

/** Read a gauge value with optional explicit range. */
export function readGauge(data) {
  assertObject(data, 'data')
  let value
  let name
  if (data.value !== undefined) {
    value = toNumber(data.value, 'data.value')
    name = data.name === undefined ? undefined : toText(data.name, 'data.name')
  } else if (Array.isArray(data.labels) && Array.isArray(data.values)) {
    if (data.values.length === 0) throw new ArgError('data.values', '不能为空')
    value = toNumber(data.values[0], 'data.values[0]')
    name = data.labels[0] === undefined ? undefined : toText(data.labels[0], 'data.labels[0]')
  } else {
    throw new ArgError('data', '仪表盘需要 {value, min?, max?} 或 {labels,values} 单值')
  }
  const min = data.min === undefined ? 0 : toNumber(data.min, 'data.min')
  const max = data.max === undefined ? Math.max(100, value) : toNumber(data.max, 'data.max')
  if (!(max > min)) throw new ArgError('data.max', `必须大于 min（min=${min}）`)
  return { value, name, min, max, empty: false }
}

/** Read the panels wrapper (spec §4.8). */
export function readPanels(data) {
  assertObject(data, 'data')
  if (!Array.isArray(data.panels)) throw new ArgError('data.panels', '必须是子图数组')
  if (data.panels.length === 0) throw new ArgError('data.panels', '不能为空')
  assertCount(data.panels.length, MAX_PANELS, 'data.panels')
  const cols = data.cols === undefined ? Math.min(3, data.panels.length <= 1 ? 1 : data.panels.length <= 4 ? 2 : 3)
    : toNumber(data.cols, 'data.cols')
  if (!Number.isInteger(cols) || cols < 1 || cols > 3) throw new ArgError('data.cols', '必须是 1–3 的整数')
  const panels = data.panels.map((entry, index) => {
    assertObject(entry, `data.panels[${index}]`)
    if (entry.chartType === undefined) throw new ArgError(`data.panels[${index}].chartType`, '不能为空')
    return {
      title: entry.title === undefined ? undefined : toText(entry.title, `data.panels[${index}].title`),
      chartType: entry.chartType,
      data: entry.data,
      xLabel: entry.xLabel === undefined ? undefined : toText(entry.xLabel, `data.panels[${index}].xLabel`),
      yLabel: entry.yLabel === undefined ? undefined : toText(entry.yLabel, `data.panels[${index}].yLabel`),
      unit: entry.unit === undefined ? undefined : toText(entry.unit, `data.panels[${index}].unit`),
    }
  })
  return { panels, cols, empty: panels.length === 0 }
}

/** Empty detection shared by every shape. */
export function isEmptyShape(shape) {
  if (shape === undefined || shape === null) return true
  if (typeof shape.empty === 'boolean') return shape.empty
  return false
}

export { MAX_CATEGORIES, MAX_SERIES, MAX_PANELS }
