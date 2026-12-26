import { installLegacyAnchorLayout } from './anchored-menus.js'
import { installExcelPreviewStyles } from './excel-preview.js'
import { installLegacyTurnNavigator } from './turn-navigator.js'
import './composer-backdrop.css'
import './dockkit-tabs.css'
import './sidebar-panels.css'
import './trigger-menu.css'
import './turn-navigator.css'
import './workspace-directory.css'

installExcelPreviewStyles(window, document, __EXCEL_PREVIEW_CSS__)
installLegacyAnchorLayout(window, document)
installLegacyTurnNavigator(window, document)
