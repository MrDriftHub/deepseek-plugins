import layout from './layout.css?inline'
import toolbar from './toolbar.css?inline'
import cards from './cards.css?inline'
import dialogs from './dialogs.css?inline'
import preview from './preview.css?inline'
import responsive from './responsive.css?inline'

// Preserve cascade order and mount one stylesheet with the panel.
export const css = [layout, toolbar, cards, dialogs, preview, responsive].join('')
