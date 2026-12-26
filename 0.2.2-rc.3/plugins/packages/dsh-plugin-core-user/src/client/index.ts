import { registerManagementPanel } from './slots/management'

export const inject = ['slots','locale','layout','access.state','access.management']
export const apply = registerManagementPanel
