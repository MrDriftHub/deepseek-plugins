import { installLegacyAnchorLayout } from './anchored-menus.js'
import { installLegacyTurnNavigator } from './turn-navigator.js'
import './composer-backdrop.css'
import './dockkit-tabs.css'
import './trigger-menu.css'
import './turn-navigator.css'
import './workspace-directory.css'

installLegacyAnchorLayout(window, document)
installLegacyTurnNavigator(window, document)
