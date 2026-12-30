import type { SubprocessTerminalSignal } from '@deepseek-ai/dsh-subprocess'
import type { NativeConnection } from './connection.js'

// Inspect the Linux controlling terminal in its own SSH session. A silent
// terminal is not evidence of an idle shell, especially with background jobs.
const inspect = [
  'import os, sys, json, signal',
  'pid = int(sys.argv[1])',
  'def fields(p):',
  '    with open("/proc/"+str(p)+"/stat") as f: return f.read().rsplit(")",1)[-1].split()',
  'tasks, groups, waiting = [], set(), False',
  'for entry in os.listdir("/proc"):',
  '    if not entry.isdecimal(): continue',
  '    try:',
  '        t = fields(entry)',
  '        if int(t[3]) != pid or not int(t[4]) or int(t[5]) <= 1: continue',
  '        if os.stat("/proc/"+entry).st_uid != os.geteuid(): continue',
  '        tasks.append((entry,t[0],t[2]))',
  '        if t[2] == t[5]:',
  '            groups.add(int(t[5]))',
  '            with open("/proc/"+entry+"/wchan") as w: waiting |= w.read().strip() in ("n_tty_read","tty_read")',
  '    except OSError: pass',
  'if len(groups) != 1: sys.exit(1)',
  'group = groups.pop()',
  'if os.getsid(group) != pid: sys.exit(1)',
  'if sys.argv[2]: os.killpg(group, getattr(signal,sys.argv[2]))',
  'print(json.dumps(dict(group=group,waiting=waiting,tasks=sorted(tasks))))',
].join('\n')

export function terminalObserver(ssh: NativeConnection, pid: number, signal: AbortSignal) {
  let last = '', revision = 0
  async function inspectSession(request?: SubprocessTerminalSignal) {
    try {
      const bytes = await ssh.capture(['/usr/bin/python3', '-I', '-B', '-c', inspect, String(pid), request ?? ''], signal)
      const text = bytes.toString()
      if (text !== last) { revision++; last = text }
      return JSON.parse(text) as { group: number; waiting: boolean; tasks: unknown[] }
    } catch (error) {
      if (request || signal.aborted) throw error
      return undefined
    }
  }
  return {
    input() { revision++ },
    async inspectForeground() {
      const facts = await inspectSession()
      return facts && { processGroupId: facts.group, inputWaiting: facts.waiting }
    },
    async inspectActivity() {
      const facts = await inspectSession()
      const state: 'idle' | 'busy' | 'unknown' = !facts ? 'unknown' : facts.tasks.length > 1 || facts.group !== pid ? 'busy'
        : facts.waiting ? 'idle' : 'unknown'
      return { state, revision } as const
    },
    async signalForeground(name: SubprocessTerminalSignal) {
      const facts = await inspectSession(name)
      if (!facts) throw new Error('SSH terminal has no foreground group')
      return facts.group
    },
  }
}
