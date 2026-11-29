import z from '@deepseek-ai/schemastery'
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from './password-policy.js'

/** Deployment settings; credentials remain in the credential service. */
export interface AuthConfig {
  admission?: 'gateway' | 'native'
  backend: string
  publicOrigin: string
  registrationEnabled: boolean
  /** `auto` makes a registered account usable immediately; `review` keeps the pending state. */
  registrationApproval: 'review' | 'auto'
  claimCodeRef: string
  bootstrapUsernameRef?: string
  bootstrapPasswordRef?: string
  sessionMaxAgeMs: number
  minPasswordLength: number
  maxSessionsPerUser: number
  maxUsers: number
  rateWindowMs: number
  rateLimit: number
  maxRateKeys: number
  maxConcurrentRequests: number
  requestTimeoutMs: number
  maxRequestBytes: number
  expirySweepMs: number
}

/** Validated plugin configuration. */
export const Config: z<AuthConfig> = z.object({
  admission: z.union([z.const('gateway'), z.const('native')]).default('gateway'),
  backend: z.string().pattern(/^[a-z][a-z0-9_-]{0,127}$/).default('postgres'),
  publicOrigin: z.string().default('http://127.0.0.1:3080'),
  registrationEnabled: z.boolean().default(true),
  registrationApproval: z.union([z.const('review'), z.const('auto')]).default('auto'),
  claimCodeRef: z.string().default('DSH_AUTH_CLAIM_CODE'),
  bootstrapUsernameRef: z.string().default('DSH_AUTH_BOOTSTRAP_USERNAME'),
  bootstrapPasswordRef: z.string().default('DSH_AUTH_BOOTSTRAP_PASSWORD'),
  sessionMaxAgeMs: z.natural().min(60000).max(2592000000).default(28800000),
  minPasswordLength: z.natural().min(MIN_PASSWORD_LENGTH).max(MAX_PASSWORD_LENGTH).default(MIN_PASSWORD_LENGTH),
  maxSessionsPerUser: z.natural().min(1).max(100).default(10),
  maxUsers: z.natural().min(1).default(10000),
  rateWindowMs: z.natural().min(1000).default(60000),
  rateLimit: z.natural().min(1).default(20),
  maxRateKeys: z.natural().min(1).default(10000),
  maxConcurrentRequests: z.natural().min(1).max(64).default(4),
  requestTimeoutMs: z.natural().min(1000).default(15000),
  maxRequestBytes: z.natural().min(1024).max(65536).default(8192),
  expirySweepMs: z.natural().min(100).max(60000).default(1000),
})

/** Accept one exact public origin; plaintext deployments are loopback-only. */
export function authOrigin(value: string): URL {
  const url = new URL(value)
  if (url.origin !== value || url.username || url.password) throw new Error('publicOrigin must be an exact origin without a path')
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname))) {
    throw new Error('User authentication requires HTTPS outside loopback')
  }
  return url
}
