import Bash from '@deepseek-ai/dsh-bash-sandbox'
import type { SshExecutionProviders } from '../scope.js'
import { EnvironmentError } from '../types.js'
import type { SshDeployment } from '../deployment.js'
import { NativeConnection } from './connection.js'
import { NativeFiles } from './files.js'
import { NativeProcesses } from './process.js'
import { NativeSandbox, confinedCommand } from './sandbox.js'

// Both devices are normally writable. Only /dev/null is granted by the
// read-only policy. Opening them checks enforcement without changing any data.
const verifyFence = [
  'import os',
  'os.close(os.open("/dev/null", os.O_WRONLY))',
  'try: os.close(os.open("/dev/zero", os.O_WRONLY))',
  'except PermissionError: pass',
  'else: raise SystemExit("SSH sandbox did not block write access")',
].join('\n')

export function nativeProviders(deployment: SshDeployment | undefined): SshExecutionProviders {
  return {
    async ssh(ctx, config) {
      if (!deployment) throw new EnvironmentError('WORKSPACE_EXECUTION_CONFIG', '请在部署环境中配置 SSH 主机和主机指纹')
      const ssh = new NativeConnection(ctx, config.workspace, config.accountHome)
      await ssh.connect(deployment, config.username)
      // Verify mandatory isolation before admitting this account, even on existing servers.
      await ssh.capture(confinedCommand(['/usr/bin/python3', '-I', '-B', '-c', verifyFence], {
        mode: 'read-only', workspaceRoot: config.workspace,
      }))
    },
    fs: NativeFiles, subprocess: NativeProcesses, sandbox: NativeSandbox, shell: Bash,
  }
}
