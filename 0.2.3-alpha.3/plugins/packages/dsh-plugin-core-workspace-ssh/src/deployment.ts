/** Resolve server-owned SSH connection settings without exposing keys through Cordis configuration. */
import { readFile } from 'node:fs/promises'
import { isIP } from 'node:net'
import { isAbsolute, join } from 'node:path'
import { EnvironmentError } from './types.js'

export interface SshDeployment {
  readonly address: string
  readonly port: number
  readonly hostKeySha256: string
  readonly administratorKey: string
  readonly memberKey: string
}

function invalid(message: string): never {
  throw new EnvironmentError('WORKSPACE_EXECUTION_CONFIG', message)
}

function validAddress(address: string): boolean {
  return isIP(address) !== 0 || (address.length <= 253 && !/^[0-9.]+$/.test(address) &&
    address.split('.').every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part)))
}

function validHostKeyFingerprint(pin: string): boolean {
  return /^SHA256:[A-Za-z0-9+/]{43}$/.test(pin) &&
    Buffer.from(pin.slice(7), 'base64').toString('base64') === pin.slice(7) + '='
}

export async function readSshDeployment(env: NodeJS.ProcessEnv): Promise<SshDeployment | undefined> {
  const address = env.DSH_SSH_HOST?.trim()
  const hostKeySha256 = env.DSH_SSH_HOST_KEY_SHA256?.trim()
  const port = env.DSH_SSH_PORT?.trim()
  if (!address && !hostKeySha256 && !port) return undefined
  if (!address || !validAddress(address)) invalid('Set DSH_SSH_HOST to an IP address or internal DNS name')
  if (port && (!/^[1-9][0-9]{0,4}$/.test(port) || Number(port) > 65535)) invalid('Invalid DSH_SSH_PORT')
  if (!hostKeySha256 || !validHostKeyFingerprint(hostKeySha256)) invalid('Invalid DSH_SSH_HOST_KEY_SHA256')
  const directory = env.DSH_CONFIG_DIR
  if (!directory || !isAbsolute(directory)) invalid('Set DSH_CONFIG_DIR to the deployment configuration directory')
  const administratorKey = join(directory, 'ssh', 'ssh-root')
  const memberKey = join(directory, 'ssh', 'ssh-member')
  const { utils } = (await import('ssh2')).default
  async function publicKey(path: string, name: string): Promise<Buffer> {
    const bytes = await readFile(path).catch(() => invalid('Cannot read ' + name))
    try {
      const key = utils.parseKey(bytes)
      if (key instanceof Error || Array.isArray(key) || !key.isPrivateKey()) invalid('Invalid private key for ' + name)
      return key.getPublicSSH()
    } finally { bytes.fill(0) }
  }
  const root = await publicKey(administratorKey, 'ssh-root')
  const user = await publicKey(memberKey, 'ssh-member')
  if (root.equals(user)) invalid('Administrator and member SSH keys must differ')
  return Object.freeze({ address, port: Number(port || 22), hostKeySha256, administratorKey, memberKey })
}
