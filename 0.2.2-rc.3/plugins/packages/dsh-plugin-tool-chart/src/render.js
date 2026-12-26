/**
 * Static rendering pipeline: ECharts SSR produces SVG, resvg rasterizes it on
 * the host. The resulting bytes are saved by the session's workspace writer.
 *
 * The host-side pipeline keeps `chart_image` usable from any session — including
 * one with no browser page connected — and keeps output byte-identical for
 * identical input.
 */

import { Resvg } from '@resvg/resvg-js'
import * as echarts from 'echarts'
import { buildFigure } from './charts.js'
import { slugify, timestampName } from './format.js'

/** Renderer failures carry a stable code for the tool result. */
export class ChartError extends Error {
  /**
   * @param {string} code - BAD_ARGS | EMPTY_DATA | RENDER_FAILED | WRITE_FAILED.
   * @param {string} message - Chinese diagnostic.
   */
  constructor(code, message) {
    super(message)
    this.name = 'ChartError'
    this.code = code
  }
}

/** Font families requested by the caller, most specific first. */
function primaryFamily(fontFamily) {
  const first = String(fontFamily ?? '').split(',')[0] ?? ''
  return first.replace(/^["'\s]+|["'\s]+$/g, '') || 'Microsoft YaHei'
}

/**
 * Render one option to SVG with ECharts' SSR renderer.
 * @param {object} option - ECharts option.
 * @param {number} width - logical width.
 * @param {number} height - logical height.
 * @returns {string} SVG document.
 */
function renderSvg(option, width, height) {
  let chart
  try {
    chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width, height, devicePixelRatio: 1 })
    chart.setOption(option)
    return chart.renderToSVGString()
  } finally {
    if (chart !== undefined) chart.dispose()
  }
}

/**
 * Rasterize an ECharts SVG document to PNG.
 * @param {string} svg - SVG document.
 * @param {{pixelRatio:number, fontFamily:string}} options - raster settings.
 * @returns {Buffer} PNG bytes.
 */
function rasterize(svg, { pixelRatio, fontFamily }) {
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'zoom', value: pixelRatio },
    font: { loadSystemFonts: true, defaultFontFamily: primaryFamily(fontFamily) },
  })
  const image = resvg.render()
  return image.asPng()
}

/**
 * Render a figure and write it to disk.
 * @param {{figure:object, style:object, openWorkspace:Function, config:object, outputPath?:string, format:string}} request - render request.
 * @returns {Promise<{path:string, width:number, height:number, bytes:number}>} written file metadata.
 */
export async function renderFigure(request) {
  const { figure, style, openWorkspace, config, outputPath } = request
  const format = request.format ?? 'png'
  const filename = `chart-${timestampName()}-${slugify(figure.title, figure.cells[0]?.type ?? 'chart')}.${format}`
  const destination = outputPath || `${config.outputDir}/${filename}`
  let workspace
  let path
  try {
    workspace = await openWorkspace()
    path = await workspace.resolvePath(destination, `.${format}`)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    if (error?.code === 'BAD_ARGS') throw new ChartError('BAD_ARGS', reason)
    throw new ChartError('WRITE_FAILED', `无法写入会话工作区：${reason}`)
  }
  const { option, empty } = buildFigure({ ...figure, echarts })

  let svg
  try {
    svg = renderSvg(option, style.width, style.height)
  } catch (error) {
    throw new ChartError('RENDER_FAILED', `图表渲染失败：${error instanceof Error ? error.message : String(error)}`)
  }

  let bytes
  let pixelWidth = style.width
  let pixelHeight = style.height
  try {
    if (format === 'svg') {
      bytes = Buffer.from(svg, 'utf8')
    } else {
      const png = rasterize(svg, { pixelRatio: style.pixelRatio, fontFamily: style.fontFamily })
      bytes = png
      pixelWidth = Math.round(style.width * style.pixelRatio)
      pixelHeight = Math.round(style.height * style.pixelRatio)
    }
  } catch (error) {
    throw new ChartError('RENDER_FAILED', `位图栅格化失败：${error instanceof Error ? error.message : String(error)}`)
  }

  try {
    await workspace.write(path, bytes)
  } catch (error) {
    throw new ChartError('WRITE_FAILED', `写入文件失败：${path}（${error instanceof Error ? error.message : String(error)}）`)
  }

  return { path, width: pixelWidth, height: pixelHeight, bytes: bytes.length, empty }
}
