import { fork } from 'node:child_process'
import { on, once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { RagError } from '../contracts/state.js'

export async function readArchive(path, name, settled, signal, visit) {
  signal.throwIfAborted()
  const child = fork(fileURLToPath(new URL('./archive-worker.js', import.meta.url)), [], {
    serialization: 'advanced',
    execArgv: ['--max-old-space-size=128'],
    env: { LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' },
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  })
  try {
    const messages = on(child, 'message', { signal, close: ['exit'] })
    child.send({ path, name, settled })
    for await (const [result] of messages) {
      if (result.done) return
      if (result.error) throw new RagError(result.status, result.error)
      await visit(result.entry)
      signal.throwIfAborted()
      child.send({ next: true })
    }
    throw new RagError(503, '解压进程中断，请稍后重试')
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const closed = once(child, 'close').catch(() => {})
      child.kill('SIGKILL')
      await closed
    }
  }
}
