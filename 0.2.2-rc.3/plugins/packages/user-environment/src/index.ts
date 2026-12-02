/** Central entry for account-scoped approvals and the composer client. */
export { apply, inject } from './account-approvals.js'
export const name = 'user-environment'

export {
  openSshExecutionScope, type ExecutionAccount, type ExecutionProvider, type SshExecutionProviders,
  type SshExecutionScope, type SshExecutionTarget, type UserExecutionService,
} from './central-execution.js'
export { EnvironmentError } from './types.js'
