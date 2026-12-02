import type { Context } from '@deepseek-ai/cordis'
import type { OfficeKit } from '@deepseek-ai/dsh-office-kit'

export const officePreviewEngineKey = 'enterpriseOfficePreviewEngine'
export type OfficePreviewEngine = Pick<OfficeKit,
  'generation' | 'getGeneration' | 'outputDirectory' | 'convert' | 'renderImages' | 'convertTo' | 'recalculate'>

export const name = 'enterprise-office-preview-engine'
export const inject = ['officeKit']

/** Expose the original converter from its named isolate without its file entry point. */
export function apply(ctx: Context): void {
  const stock = ctx.officeKit
  const engine: OfficePreviewEngine = Object.freeze({
    generation: stock.generation, outputDirectory: stock.outputDirectory,
    getGeneration: stock.getGeneration.bind(stock),
    convert: stock.convert.bind(stock),
    renderImages: stock.renderImages.bind(stock),
    convertTo: stock.convertTo.bind(stock),
    recalculate: stock.recalculate.bind(stock),
  })
  ctx.effect(() => ctx.provide(officePreviewEngineKey, engine))
}
