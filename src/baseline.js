/**
 * 基线推荐：用实际采集数据算出「这台机器应该用什么阈值」。
 *
 * 为什么不能一律用分位数推阈值：
 *   一台跑推理的机器 GPU 利用率 P95 就是 99%，照 P99.5×1.05 推会得到 100%，
 *   等于永远不告警；反过来一台平时 5% 的空闲机器，P99.5 只有 6%，
 *   推出来的阈值会让任何正常业务都触发告警。
 *
 * 所以按指标语义分三类：
 *   satur  资源耗尽（内存、显存、磁盘、温度）—— 用绝对安全上限做地板，基线只用来抬天花板
 *   util   资源打满（GPU 利用率、负载）—— 只在「长期不降」时有意义，基线高是正常的
 *   fault  故障信号（重传、丢包、iowait）—— 任何异常都值得看，用绝对值
 *
 * 推荐只写到看板的提示条，用户点「应用」才落盘。自动改阈值是危险的：
 * 用户不知道它什么时候变的，出问题时也对不上号。
 */

import { readdir } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'
import { join } from 'node:path'

/** 基线期长度：至少积累这么久才给推荐。 */
export const BASELINE_MIN_HOURS = 24

/** 至少要有这么多个采样点，否则分位数没有意义。 */
export const BASELINE_MIN_SAMPLES = 720

/**
 * 指标规则表。
 *
 * kind 决定推荐方式，floor/ceil 是绝对保护区间：
 *   - 低于 floor 的推荐值会被抬到 floor（防止把阈值定得太松）
 *   - 高于 ceil 的推荐值会被压到 ceil（防止定成永远不会触发的值）
 */
export const RULES = {
  'cpu.util': {
    kind: 'satur', floor: 60, ceil: 99,
    label: 'CPU 使用率', unit: '%',
  },
  'mem.used_pct': {
    kind: 'satur', floor: 70, ceil: 99,
    label: '内存使用率', unit: '%',
  },
  'swap.used_pct': {
    kind: 'satur', floor: 20, ceil: 95,
    label: 'Swap 使用率', unit: '%',
  },
  'gpu.mem_pct': {
    // 显存常驻是推理服务的常态，地板设高一点
    kind: 'satur', floor: 90, ceil: 99.5,
    label: 'GPU 显存', unit: '%',
  },
  'gpu.temp': {
    kind: 'satur', floor: 75, ceil: 95,
    label: 'GPU 温度', unit: '°C',
  },
  'disk.used_pct': {
    // 磁盘只涨不跌，用绝对阈值而不是分位数
    kind: 'satur', floor: 80, ceil: 95, absolute: true,
    label: '磁盘使用率', unit: '%',
  },
  'disk.inode_pct': {
    kind: 'satur', floor: 80, ceil: 95, absolute: true,
    label: 'inode 使用率', unit: '%',
  },
  'gpu.util': {
    kind: 'util', floor: 90, ceil: 100,
    label: 'GPU 利用率', unit: '%',
  },
  'gpu.power_pct': {
    kind: 'util', floor: 90, ceil: 100,
    label: 'GPU 功耗', unit: '%',
  },
  'load.per_core': {
    kind: 'util', floor: 1.0, ceil: 16,
    label: '负载/核', unit: '',
  },
  'cpu.iowait': {
    kind: 'fault', floor: 5, ceil: 60,
    label: 'IO 等待', unit: '%',
  },
  'cpu.steal': {
    kind: 'fault', floor: 2, ceil: 50,
    label: 'CPU 被抢', unit: '%',
  },
  'mem.psi_some': {
    kind: 'fault', floor: 5, ceil: 80,
    label: '内存压力', unit: '%',
  },
  'io.psi_some': {
    kind: 'fault', floor: 5, ceil: 80,
    label: 'IO 压力', unit: '%',
  },
  'net.retrans_pct': {
    kind: 'fault', floor: 0.5, ceil: 20,
    label: 'TCP 重传率', unit: '%',
  },
  'disk.io_util': {
    kind: 'fault', floor: 70, ceil: 99,
    label: '磁盘繁忙度', unit: '%',
  },
  'disk.io_await': {
    // 单位是毫秒：NVMe 正常 0.5ms、SATA SSD 1-3ms、机械盘 10ms 都算健康，
    // 所以地板要取「用户真能感觉到卡」的量级，不能贴着 0。
    kind: 'fault', floor: 50, ceil: 500,
    label: '磁盘等待', unit: 'ms',
  },
}

/** 线性插值分位数（与 numpy 默认口径一致）。 */
export function percentile(sorted, q) {
  if (!sorted || sorted.length === 0) return null
  if (sorted.length === 1) return sorted[0]
  const pos = ((sorted.length - 1) * q) / 100
  const lo = Math.floor(pos)
  const hi = Math.min(lo + 1, sorted.length - 1)
  const frac = pos - lo
  return sorted[lo] + (sorted[hi] - sorted[lo]) * frac
}

/** 统计一组数值。 */
export function summarize(values) {
  const v = values.filter((x) => x !== null && x !== undefined && Number.isFinite(x))
  if (v.length === 0) return null
  v.sort((a, b) => a - b)
  return {
    n: v.length,
    min: round(v[0]),
    p50: round(percentile(v, 50)),
    p95: round(percentile(v, 95)),
    p99: round(percentile(v, 99)),
    p995: round(percentile(v, 99.5)),
    p999: round(percentile(v, 99.9)),
    max: round(v[v.length - 1]),
  }
}

function round(x) {
  if (x === null || x === undefined) return null
  return Math.round(x * 100) / 100
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v))
}

/**
 * 根据统计量推荐阈值。
 *
 * @param {string} key 指标名
 * @param {object} st summarize() 的结果
 * @returns {{warn:number, crit:number, reason:string}|null}
 */
export function recommend(key, st) {
  const rule = RULES[key]
  if (!rule || !st || st.n < 10) return null

  const { kind, floor, ceil } = rule

  if (rule.absolute) {
    // 磁盘类：只涨不跌，分位数没有意义，直接用绝对阈值
    return {
      warn: floor,
      crit: Math.min(ceil, floor + 7),
      reason: `磁盘容量只增不减，用绝对阈值 ${floor}/${Math.min(ceil, floor + 7)}`,
    }
  }

  if (kind === 'satur') {
    // 资源耗尽：以「峰值 + 一点余量」为告警线，但要落在 [floor, ceil] 内
    const peak = st.max ?? st.p99
    // 先算 warn，再把 crit 抬到 warn 之上；ceil 太紧时让 crit = warn 也接受，
    // 但不能出现 crit < warn 这种自相矛盾的组合。
    const warn = clamp(Math.max(peak * 1.02, floor), floor, ceil)
    const crit = clamp(Math.max(warn + 5, peak * 1.05), warn, Math.max(ceil, warn))
    return {
      warn: round(warn),
      crit: round(crit),
      reason: `峰值 ${peak}，留 2% 余量后夹在 [${floor}, ${ceil}]`,
    }
  }

  if (kind === 'util') {
    // 资源打满：基线高是正常的，只在长期贴顶时才值得看。
    // 用 max 而不是 P95——空闲机器的 P95 可能接近 0，而一旦有负载就会冲到高位，
    // 拿 P95 推阈值会得到「永远不会触发」的数字。
    const peak = st.max ?? st.p95 ?? floor
    const warn = clamp(Math.max(peak * 0.98, floor), floor, ceil)
    const crit = clamp(Math.max(warn + 2, ceil), warn, ceil)
    return {
      warn: round(warn),
      crit: round(crit),
      reason: peak >= floor
        ? `峰值 ${peak}，阈值只捕获持续不降`
        : `峰值 ${peak} 低于地板，按 ${floor} 设置`,
    }
  }

  // fault：故障信号，基线只用来判断「有没有异常」。
  // 基线为 0（本机没有 IO 等待、没有重传）时，阈值完全由 floor 决定，
  // 所以 floor 要取「真的算异常」的量级，不能贴着 0。
  const p99 = st.p99 ?? st.max
  const warn = clamp(Math.max((p99 ?? 0) * 1.5, floor), floor, ceil)
  const crit = clamp(Math.max(warn * 2, floor * 2), warn, Math.max(ceil, warn))
  return {
    warn: round(warn),
    crit: round(crit),
    reason: `基线 P99 ${p99}，告警线取 1.5 倍并夹在 [${floor}, ${ceil}]`,
  }
}

/** 从一条采集记录里取某个指标的原始值。 */
function pickValue(key, r) {
  switch (key) {
    case 'cpu.util': return r.cpu?.util
    case 'cpu.iowait': return r.cpu?.iowait
    case 'cpu.steal': return r.cpu?.steal
    case 'load.per_core':
      return r.load?.load1 !== undefined && r.ncpu ? r.load.load1 / r.ncpu : null
    case 'mem.used_pct': return r.mem?.used_pct
    case 'swap.used_pct': return r.mem?.swap_used_pct
    case 'mem.psi_some': return r.psi?.memory?.avg10
    case 'io.psi_some': return r.psi?.io?.avg10
    case 'net.retrans_pct': return r.net?.tcp?.retrans_pct
    case 'gpu.util': return maxOf(r.gpu, 'util_pct')
    case 'gpu.mem_pct': return maxOf(r.gpu, 'mem_used_pct')
    case 'gpu.temp': return maxOf(r.gpu, 'temp_c')
    case 'gpu.power_pct': return maxOf(r.gpu, 'power_pct')
    case 'disk.used_pct': return diskTotalPct(r.disks)
    case 'disk.inode_pct': return maxOf(r.disks, 'inode_pct')
    case 'disk.io_util': return maxOf(Object.values(r.disk_io || {}), 'util')
    case 'disk.io_await': return maxOf(Object.values(r.disk_io || {}), 'await_ms')
    default: return null
  }
}

function maxOf(arr, field) {
  if (!Array.isArray(arr) || arr.length === 0) return null
  let max = null
  for (const item of arr) {
    const v = item?.[field]
    if (v === null || v === undefined || !Number.isFinite(Number(v))) continue
    const n = Number(v)
    if (max === null || n > max) max = n
  }
  return max
}

/** 与看板磁盘卡片同口径：按块设备去重后的合计使用率。 */
function diskTotalPct(disks) {
  if (!Array.isArray(disks) || disks.length === 0) return null
  const byDev = new Map()
  for (const d of disks) {
    if (!d || d.used_pct === null || d.used_pct === undefined) continue
    if (!Number.isFinite(d.total_bytes) || !Number.isFinite(d.used_bytes)) continue
    const k = d.block_dev || d.dev || d.mount
    const prev = byDev.get(k)
    if (!prev || String(d.mount).length < String(prev.mount).length) byDev.set(k, d)
  }
  if (byDev.size === 0) return null
  let total = 0
  let used = 0
  for (const d of byDev.values()) { total += d.total_bytes; used += d.used_bytes }
  return total > 0 ? (used / total) * 100 : null
}

/** 流式读一个 jsonl，只取需要的字段。 */
async function readSlim(path, wantGpu, wantDisks, wantDiskIo) {
  const out = []
  const stream = createReadStream(path, { encoding: 'utf8' })
  const rl = createInterface({ input: stream, crlfDelay: Infinity })
  try {
    for await (const line of rl) {
      if (!line) continue
      let r
      try { r = JSON.parse(line) } catch { continue }
      const slim = {
        ts_ms: r.ts_ms,
        cpu: r.cpu ? { util: r.cpu.util, iowait: r.cpu.iowait, steal: r.cpu.steal } : undefined,
        load: r.load ? { load1: r.load.load1 } : undefined,
        ncpu: r.ncpu,
        mem: r.mem ? { used_pct: r.mem.used_pct, swap_used_pct: r.mem.swap_used_pct } : undefined,
        psi: r.psi ? { memory: r.psi.memory, io: r.psi.io } : undefined,
        net: r.net ? { tcp: r.net.tcp ? { retrans_pct: r.net.tcp.retrans_pct } : undefined } : undefined,
      }
      if (wantGpu && Array.isArray(r.gpu)) {
        slim.gpu = r.gpu.map((g) => ({
          util_pct: g.util_pct, mem_used_pct: g.mem_used_pct,
          temp_c: g.temp_c, power_pct: g.power_pct,
        }))
      }
      if (wantDisks && Array.isArray(r.disks)) {
        slim.disks = r.disks.map((d) => ({
          mount: d.mount, block_dev: d.block_dev, used_pct: d.used_pct,
          inode_pct: d.inode_pct, total_bytes: d.total_bytes, used_bytes: d.used_bytes,
        }))
      }
      if (wantDiskIo && r.disk_io) {
        slim.disk_io = Object.fromEntries(
          Object.entries(r.disk_io).map(([k, v]) => [k, { util: v.util, await_ms: v.await_ms }]),
        )
      }
      out.push(slim)
    }
  } catch {
    // 单个文件读失败不影响整体
  } finally {
    rl.close()
    stream.destroy()
  }
  return out
}

/**
 * 计算基线推荐。
 *
 * @param {object} opts
 * @param {string} opts.dataDir 数据目录
 * @param {object} [opts.currentThresholds] 当前阈值，用于标出「和现在不同」的项
 * @param {number} [opts.now] 当前时间，测试时可注入
 * @param {number} [opts.minHours] 覆盖基线期长度
 */
export async function computeBaseline(opts) {
  const { dataDir, currentThresholds = {}, now = Date.now(), minHours = BASELINE_MIN_HOURS } = opts

  const dir = join(dataDir, 'metrics')
  let files = []
  try {
    files = (await readdir(dir)).filter((f) => f.startsWith('metrics-') && f.endsWith('.jsonl')).sort()
  } catch {
    return emptyResult(minHours, now, '还没有任何采集数据')
  }
  if (files.length === 0) {
    return emptyResult(minHours, now, '还没有任何采集数据')
  }

  // 只看最近 minHours 天内的文件（基线期通常 1 天，留 2 天余量）
  const keep = files.slice(-Math.max(2, Math.ceil(minHours / 24) + 1))
  const all = []
  for (const f of keep) {
    const batch = await readSlim(join(dir, f), true, true, true)
    for (const r of batch) all.push(r)
  }
  if (all.length === 0) {
    return emptyResult(minHours, now, '采集文件里没有有效记录')
  }

  // 时间跨度直接从已读到的记录里取，不再重复读文件
  const times = all.map((r) => r.ts_ms).filter((t) => Number.isFinite(t)).sort((a, b) => a - b)
  const first = times[0] ?? now
  const last = times[times.length - 1] ?? now
  const spanHours = (last - first) / 3600000
  const ready = spanHours >= minHours && all.length >= BASELINE_MIN_SAMPLES

  // 逐指标统计
  const series = {}
  for (const key of Object.keys(RULES)) {
    series[key] = []
  }
  for (const r of all) {
    for (const key of Object.keys(RULES)) {
      const v = pickValue(key, r)
      if (v !== null && v !== undefined && Number.isFinite(v)) series[key].push(v)
    }
  }

  const stats = {}
  const recommendations = {}
  for (const [key, values] of Object.entries(series)) {
    const st = summarize(values)
    if (!st) continue
    stats[key] = st
    const rec = recommend(key, st)
    if (!rec) continue
    const cur = currentThresholds[key] || {}
    recommendations[key] = {
      ...rec,
      label: RULES[key].label,
      unit: RULES[key].unit,
      kind: RULES[key].kind,
      stats: st,
      current: { warn: cur.warn ?? null, crit: cur.crit ?? null },
      changed: cur.warn !== rec.warn || cur.crit !== rec.crit,
    }
  }

  return {
    ready,
    reason: ready
      ? `已积累 ${spanHours.toFixed(1)} 小时、${all.length} 个采样点`
      : `还需积累 ${Math.max(0, minHours - spanHours).toFixed(1)} 小时（当前 ${spanHours.toFixed(1)} 小时、${all.length} 个采样点）`,
    span_hours: round(spanHours),
    samples: all.length,
    first_sample: new Date(first).toISOString(),
    last_sample: new Date(last).toISOString(),
    min_hours: minHours,
    min_samples: BASELINE_MIN_SAMPLES,
    stats,
    recommendations,
  }
}

function emptyResult(minHours, now, reason) {
  return {
    ready: false,
    reason,
    span_hours: 0,
    samples: 0,
    first_sample: null,
    last_sample: null,
    min_hours: minHours,
    min_samples: BASELINE_MIN_SAMPLES,
    stats: {},
    recommendations: {},
  }
}
