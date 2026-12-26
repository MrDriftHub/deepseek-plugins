import type { Agent, AgentHandle } from '@deepseek-ai/dsh-agent'
import { EnvironmentError } from '../types.js'

/** Same-package command for waiting for the official Agent lifetimes to stop. */
export const accountExecutionDrainKey = 'enterpriseAccountExecutionDrain'

export interface AccountExecutionDrain {
  activeAccounts(): readonly string[]
  drain(accountId: string): Promise<void>
}

interface AccountExecution {
  readonly handles: Set<AgentHandle>
  readonly operations: Set<Promise<unknown>>
  draining?: Promise<void>
}

export class AccountExecutions implements AccountExecutionDrain {
  private readonly accounts = new Map<string, AccountExecution>()

  constructor(private readonly drainDescendants?: (roots: readonly Agent[]) => Promise<void>) {}

  activeAccounts(): readonly string[] { return [...this.accounts.keys()] }

  snapshotActiveAgents(): readonly Agent[] {
    return [...this.accounts.values()].flatMap(account => account.draining === undefined
      ? [...account.handles].map(handle => handle.agent) : [])
  }

  run<T>(accountId: string, operation: () => Promise<T>): Promise<T> {
    const account = this.account(accountId)
    if (account.draining !== undefined) {
      throw new EnvironmentError('EXECUTION_ACCOUNT_DRAINING', 'The account execution is stopping')
    }
    const pending = Promise.resolve().then(operation)
    account.operations.add(pending)
    return pending.finally(() => {
      account.operations.delete(pending)
      this.release(accountId, account)
    })
  }

  own(accountId: string, handle: AgentHandle): void {
    const account = this.account(accountId)
    handle.agent.ctx.effect(() => () => {
      account.handles.delete(handle)
      this.release(accountId, account)
    }, 'account execution handle registry')
    account.handles.add(handle)
  }

  async drain(accountId: string): Promise<void> {
    const account = this.accounts.get(accountId)
    if (account === undefined) return
    if (account.draining !== undefined) return account.draining
    const draining = (async () => {
      await Promise.allSettled(account.operations)
      const handles = [...account.handles]
      const failures: unknown[] = []
      try {
        await this.drainDescendants?.(handles.map(handle => handle.agent))
      } catch (error) {
        failures.push(error)
      }
      const stopped = await Promise.allSettled(handles.map(handle => handle.dispose()))
      failures.push(...stopped.flatMap(result => result.status === 'rejected' ? [result.reason] : []))
      if (failures.length > 0) throw new AggregateError(failures, 'Could not stop every Agent for this account')
    })()
    account.draining = draining
    try { await draining }
    finally {
      account.draining = undefined
      this.release(accountId, account)
    }
  }

  private account(id: string): AccountExecution {
    let account = this.accounts.get(id)
    if (account === undefined) {
      account = { handles: new Set(), operations: new Set() }
      this.accounts.set(id, account)
    }
    return account
  }

  private release(id: string, account: AccountExecution): void {
    if (account.operations.size === 0 && account.handles.size === 0 && account.draining === undefined) this.accounts.delete(id)
  }
}
