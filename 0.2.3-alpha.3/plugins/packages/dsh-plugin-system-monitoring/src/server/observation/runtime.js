import * as filesystem from 'node:fs/promises'

// A missing controller, quota or mount must not turn into a zero measurement.
async function read(operation) {
  try { return await operation() } catch { return null }
}

function counter(value) {
  const n = Number(value)
  return value != null && value !== '' && Number.isSafeInteger(n) && n >= 0 ? n : null
}

async function cgroupMetrics(fs) {
  const membership = await read(() => fs.readFile('/proc/self/cgroup','utf8'))
  const path = membership?.match(/^0::(\/[^\n]*)$/m)?.[1]
  if (!path || path.split('/').includes('..')) return {}
  const base = '/sys/fs/cgroup' + (path === '/' ? '' : path)
  const [stat,max,current,limit] = await Promise.all(
    ['cpu.stat','cpu.max','memory.current','memory.max'].map(file =>
      read(async () => (await fs.readFile(base+'/'+file,'utf8')).trim())))
  const [quota,period] = (max ?? '').split(/\s+/).map(counter)
  return {
    usec:counter(stat?.match(/^usage_usec\s+(\d+)$/m)?.[1]),
    cpuLimit:quota && period ? quota / period : null,
    containerMemory:counter(current), memoryLimit:counter(limit),
  }
}

async function interfaceCounters(fs) {
  const raw=await fs.readFile('/proc/net/dev','utf8')
  const interfaces=new Map()
  for (const line of raw.split('\n').slice(2)) {
    if (!line.trim()) continue
    const colon=line.lastIndexOf(':')
    const name=line.slice(0,colon).trim()
    if (colon<1 || !name || interfaces.has(name)) return null
    if (name==='lo') continue
    const fields=line.slice(colon+1).trim().split(/\s+/)
    const rx=counter(fields[0]), tx=counter(fields[8])
    if (rx==null || tx==null) return null
    interfaces.set(name,{rx,tx})
  }
  return interfaces.size ? interfaces : null
}

async function containerMetrics(fs) {
  // On a standalone Linux host these sources can include unrelated processes.
  if (!await read(async () => { await fs.access('/.dockerenv'); return true }) &&
      !await read(async () => { await fs.access('/run/.containerenv'); return true })) return {}
  const [cgroup,network]=await Promise.all([cgroupMetrics(fs),read(()=>interfaceCounters(fs))])
  return {...cgroup,network}
}

// Check counters per interface, so traffic elsewhere cannot hide a reset.
function networkRates(current,previous,seconds) {
  const missing={netRx:null,netTx:null}
  if (!current || current.size!==previous?.size || seconds<=0) return missing
  let rx=0,tx=0
  for (const [name,next] of current) {
    const last=previous.get(name)
    if (!last || next.rx<last.rx || next.tx<last.tx) return missing
    rx+=next.rx-last.rx
    tx+=next.tx-last.tx
  }
  return {netRx:rx/seconds,netTx:tx/seconds}
}

// Both CPU series use one logical core as 100%, independently of any quota.
// Use elapsed monotonic time so delayed samples and clock corrections are harmless.
export function createSampler({fs=filesystem, platform=process.platform, now=()=>performance.now(),
  cpu=process.cpuUsage, rss=process.memoryUsage.rss}={}) {
  let previous, pending
  async function sample() {
    const at = now()
    const [usage,processRss,container,disk] = await Promise.all([
      read(cpu), read(rss), platform==='linux' ? containerMetrics(fs) : {},
      read(() => fs.statfs('/var/lib/dsh',{bigint:true})),
    ])
    const usec = usage ? counter(usage.user + usage.system) : null
    const elapsed = previous ? (at-previous.at)*1000 : 0
    function percent(current,last) {
      if (elapsed<=0 || current==null || last==null || current<last) return null
      return (current-last)*100/elapsed
    }
    const processCpu = percent(usec,previous?.process)
    const containerCpu = percent(container.usec,previous?.container)
    const rates=networkRates(container.network,previous?.network,elapsed/1e6)
    previous = {at, process:usec, container:container.usec, network:container.network}
    // Block counts use the fundamental size. On shared mounts the I/O size can be much larger.
    const size=disk?.frsize>0 ? disk.frsize : disk?.bsize
    const bytes = blocks => size>0 && blocks!=null ? counter(blocks*size) : null
    return {
      processCpu, processRss:counter(processRss), containerCpu, cpuLimit:container.cpuLimit ?? null,
      containerMemory:container.containerMemory ?? null, memoryLimit:container.memoryLimit ?? null,
      diskAvailable:bytes(disk?.bavail), diskTotal:bytes(disk?.blocks),
      ...rates,
    }
  }
  // Coalesce overlapping reads without retaining timers or file descriptors.
  return () => pending ??= sample().finally(() => { pending=undefined })
}
