/**
 * `chart_image`: draw caller-supplied data as a static chart image and save it.
 *
 * Host-side rendering (ECharts SSR → SVG → resvg PNG) keeps the tool usable in
 * any session, including one without a connected browser page.
 */

import { defineTool } from '@deepseek-ai/dsh-tools'
import z from '@deepseek-ai/schemastery'
import { ArgError } from './data.js'
import { ChartError, renderFigure } from './render.js'
import { prepareFigure } from './figure.js'
import { BASE_HEIGHT, BASE_WIDTH, CHART_TYPE_CHOICES, CHART_TYPES, DEFAULT_FONT } from './format.js'
import { openWorkspaceOutput } from './workspace-output.js'

/** Cordis plugin name. */
export const name = 'chart-image'

/** Resolve and write files through the calling session's execution providers. */
export const inject = ['tools', 'workingDirectory', 'fs', 'sandboxPolicy', 'subprocess']

/** Deployment defaults, editable in the profile patch. */
export const Config = z.object({
  outputDir: z.string().default('.cache/charts')
    .description('未传 outputPath 时的输出目录；相对路径以会话工作目录为准。'),
  fontFamily: z.string().default(DEFAULT_FONT)
    .description('默认字体栈，决定中文渲染字体。'),
  width: z.number().default(BASE_WIDTH).description('默认画布宽度（逻辑像素）。'),
  height: z.number().default(BASE_HEIGHT).description('默认画布高度（逻辑像素）。'),
  pixelRatio: z.number().default(2).description('默认像素倍率，1–4。'),
})

const AXIS_TYPES = ['category', 'time', 'log']

/** A short, stable description of every accepted data shape, for the tool schema. */
const DATA_HELP = [
  '数据对象，按图类型选一种形态：',
  '{labels,values} 单序列；{categories,series:[{name,data}]} 宽表；{rows:[{category,series?,value}]} 长表；',
  '{matrix,xLabels,yLabels} 热力矩阵；{tree} 层次；{nodes,links} 桑基/关系；{ohlcv,times} K 线；',
  '{points:[{x,y,size?,group?}]} 散点/气泡/地图散点；{groups:[{name,values}]} 箱线原始样本；',
  '{values} 直方图样本；{value,min?,max?} 仪表盘；{panels:[{title?,chartType,data,xLabel?,yLabel?,unit?}],cols?} 多子图；',
  'map / geo_scatter 还需 data.geoJSON；scatter 可加 data.trendLine:true。',
].join('')

/**
 * Register the `chart_image` tool for this composition.
 * @param {import('@deepseek-ai/cordis').Context} ctx - context providing the tool registry.
 * @param {object} config - resolved plugin config.
 */
export function apply(ctx, config) {
  const settings = {
    outputDir: config?.outputDir ?? '.cache/charts',
    fontFamily: config?.fontFamily ?? DEFAULT_FONT,
    width: Number(config?.width) || BASE_WIDTH,
    height: Number(config?.height) || BASE_HEIGHT,
    pixelRatio: Number(config?.pixelRatio) || 2,
  }

  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'chart_image',
    description: '把调用方给出的数据画成静态图表图片并保存，返回文件路径与像素尺寸；不查库、不交互。'
      + `支持 ${CHART_TYPES.join(' / ')}，以及 chartType=panels 的多子图组合。`
      + '可组合 sort/topN/stack/annotations/panels。'
      + '坐标范围、刻度、占比与分箱由数据计算；中文用系统字体渲染；同一输入两次调用字节一致。',
    parameters: {
      chartType: {
        type: 'string',
        enum: CHART_TYPE_CHOICES,
        description: '图表类型；数据在 data.panels 中给多子图时用 panels，也可省略。',
      },
      data: { type: 'json', required: true, description: DATA_HELP },
      title: { type: 'string', required: true, description: '图表标题，同时作为默认文件名的短标识。' },
      subtitle: { type: 'string', description: '副标题，显示在标题下方。' },
      unit: { type: 'string', description: '数值单位，拼进数值轴标题与数值标签，如 起、个、%。' },
      xLabel: { type: 'string', description: '横轴的轴标题；横向柱状图里它是数值轴。' },
      yLabel: { type: 'string', description: '纵轴的轴标题；横向柱状图里它是分类轴。' },
      yAxis2Name: { type: 'string', description: 'dual_axis 右侧第二数值轴的标题。' },
      sort: { type: 'string', enum: ['none', 'asc', 'desc'], description: '按各分类合计排序分类轴，默认 none。' },
      topN: { type: 'integer', description: '只保留合计前 N 个分类，其余合并为「其他」（1–100）。' },
      numberFormat: {
        type: 'string', enum: ['plain', 'thousand', 'percent'],
        description: '数值格式：plain 原样、thousand 千分位、percent 加百分号，默认 thousand。',
      },
      decimals: { type: 'integer', description: '数值小数位，默认 0；饼图/百分比标签至少 1 位。' },
      showValueLabels: { type: 'boolean', description: '是否显示数值标签，默认 true。' },
      legend: { type: 'string', enum: ['auto', 'top', 'right', 'none'], description: '图例位置，默认 auto（子图内默认不画图例）。' },
      annotations: {
        type: 'object',
        additionalProperties: true,
        properties: {
          mean: { type: 'json', description: 'true 按数据求均值线，或直接给数值。' },
          target: { type: 'number', description: '目标线数值。' },
          threshold: { type: 'number', description: '阈值线数值。' },
          area: { type: 'json', description: '区间高亮 [下限,上限]。' },
        },
        description: '参考线/区间标注，作用于首条序列。',
      },
      xAxisType: { type: 'string', enum: AXIS_TYPES, description: '横轴类型，默认 category。' },
      yAxisType: {
        type: 'string', enum: AXIS_TYPES,
        description: '数值轴取 category（线性）或 log（对数）；log 要求数值全部大于 0。',
      },
      stack: { type: 'string', enum: ['none', 'normal', 'percent'], description: '柱/面积的堆叠方式，默认 none。' },
      palette: { type: 'array', items: { type: 'string' }, description: '覆盖默认 10 色板，最多 10 色。' },
      theme: { type: 'string', enum: ['default', 'print'], description: '配色主题，默认 default；print 使用更深的文字与轴线。' },
      width: { type: 'integer', description: '画布宽度（逻辑像素），默认 1600。' },
      height: { type: 'integer', description: '画布高度（逻辑像素），默认 900。' },
      pixelRatio: { type: 'number', description: '像素倍率 1–4，默认 2，输出 PNG 为 width×height×pixelRatio。' },
      fontFamily: { type: 'string', description: "字体栈，默认 'Microsoft YaHei','PingFang SC',sans-serif。" },
      backgroundColor: { type: 'string', description: '背景色，默认 #ffffff，可传 transparent。' },
      format: { type: 'string', enum: ['png', 'svg'], description: '输出格式，默认 png；svg 为矢量文件。' },
      outputPath: { type: 'string', description: '会话工作区内的输出路径（.png/.svg）；相对路径以会话工作目录为准，默认 .cache/charts/。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        properties: {
          ok: { type: 'boolean', required: true, description: '成功为 true，失败为 false。' },
          path: { type: 'string', description: '写入的绝对文件路径。' },
          width: { type: 'number', description: '图片像素宽度（PNG 已乘以 pixelRatio）。' },
          height: { type: 'number', description: '图片像素高度。' },
          bytes: { type: 'number', description: '文件字节数。' },
          panels: { type: 'number', description: '多子图模式下的子图数量。' },
          error: {
            type: 'object',
            additionalProperties: true,
            properties: {
              code: { type: 'string', required: true, description: 'BAD_ARGS | EMPTY_DATA | RENDER_FAILED | WRITE_FAILED。' },
              message: { type: 'string', required: true, description: '中文错误说明。' },
            },
          },
        },
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    presentCall: (args) => ({
      card: 'generic',
      title: typeof args.title === 'string' && args.title !== '' ? `生成图表图片：${args.title}` : '生成图表图片',
      kind: 'other',
    }),
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      try {
        const session = exec.agent?.session?.id
        const permitted = () => {
          const owner = session && ctx.get('platform.sessionOwnership')?.accountOfSession(session)
          return !!owner && ctx.get('userAuth')?.authorizeUser(owner, 'system.self.access')?.user.id === owner
        }
        if (!permitted()) return { ok: false, error: { code: 'FORBIDDEN', message: '无权生成图表' } }
        const { figure, style, panels } = prepareFigure(args, settings)
        const written = await renderFigure({
          figure,
          style,
          openWorkspace: () => {
            if (!permitted()) throw new Error('无权生成图表')
            return openWorkspaceOutput(ctx, exec)
          },
          config: settings,
          outputPath: style.outputPath,
          format: style.format,
        })
        const result = {
          ok: true,
          path: written.path,
          width: written.width,
          height: written.height,
          bytes: written.bytes,
        }
        if (panels !== undefined) result.panels = panels
        return result
      } catch (error) {
        if (error instanceof ArgError) {
          return { ok: false, error: { code: 'BAD_ARGS', message: error.message } }
        }
        if (error instanceof ChartError) {
          return { ok: false, error: { code: error.code, message: error.message } }
        }
        return {
          ok: false,
          error: {
            code: 'RENDER_FAILED',
            message: `渲染失败：${error instanceof Error ? error.message : String(error)}`,
          },
        }
      }
    },
  })))
}
