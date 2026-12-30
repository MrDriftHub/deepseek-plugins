import Bash from '@deepseek-ai/dsh-bash-sandbox'
import type { SshExecutionProviders } from '../scope.js'
import { EnvironmentError } from '../types.js'
import type { SshDeployment } from '../deployment.js'
import { NativeConnection } from './connection.js'
import { NativeFiles } from './files.js'
import { NativeProcesses } from './process.js'
import { NativeSandbox } from './sandbox.js'

export function nativeProviders(deployment: SshDeployment | undefined): SshExecutionProviders {
  return {
    async ssh(ctx, config) {
      if (!deployment) throw new EnvironmentError('WORKSPACE_EXECUTION_CONFIG', '请在部署环境中配置 SSH 主机和主机指纹')
      const ssh = new NativeConnection(ctx, config.workspace, config.accountHome)
      await ssh.connect(deployment, config.username)
    },
    fs: NativeFiles, subprocess: NativeProcesses, sandbox: NativeSandbox, shell: Bash,
  }
}
