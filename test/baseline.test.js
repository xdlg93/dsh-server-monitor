/**
 * 基线推荐测试：分位数、三类语义规则、边界保护、状态机。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import {
  percentile, summarize, recommend, computeBaseline, RULES,
  BASELINE_MIN_HOURS, BASELINE_MIN_SAMPLES,
} from '../src/baseline.js'

test('percentile 与 numpy 默认口径一致', () => {
  const v = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
  assert.equal(percentile(v, 50), 5.5)
  assert.equal(percentile(v, 0), 1)
  assert.equal(percentile(v, 100), 10)
  assert.equal(percentile([], 50), null)
  assert.equal(percentile([7], 99), 7)
})

test('summarize 给出完整分位', () => {
  const v = Array.from({ length: 1000 }, (_, i) => i)
  const s = summarize(v)
  assert.equal(s.n, 1000)
  assert.equal(s.min, 0)
  assert.equal(s.max, 999)
  assert.ok(s.p50 > 490 && s.p50 < 510)
  assert.ok(s.p99 > 980)
})

test('summarize 过滤 null 与非数值', () => {
  const s = summarize([1, null, 3, undefined, NaN, 5])
  assert.equal(s.n, 3)
  assert.equal(s.min, 1)
  assert.equal(s.max, 5)
  assert.equal(summarize([]), null)
})

test('satur 类：峰值高时阈值跟着抬高，但有上限', () => {
  // 内存平时 90%，峰值 95%
  const r = recommend('mem.used_pct', summarize(Array(10).fill(85).concat([88, 90, 92, 95])))
  assert.ok(r, '应给出推荐')
  assert.ok(r.warn > 95, 'warn 应高于峰值')
  assert.ok(r.crit >= r.warn, 'crit 不能低于 warn')
  assert.ok(r.crit <= RULES['mem.used_pct'].ceil, 'crit 不能超过上限')
})

test('satur 类：基线很低时用地板，不会定得过松', () => {
  // CPU 平时只有 2%
  const r = recommend('cpu.util', summarize([1, 2, 2, 3, 1, 2, 2, 3, 1, 2, 2, 3]))
  assert.equal(r.warn, RULES['cpu.util'].floor, '应落在地板 60')
  assert.ok(r.crit > r.warn)
})

test('satur 类：峰值超过上限时被压到 ceil', () => {
  // 显存 99.9%
  const r = recommend('gpu.mem_pct', summarize(Array(8).fill(98).concat([99, 99.5, 99.9])))
  assert.ok(r.warn <= RULES['gpu.mem_pct'].ceil)
  assert.ok(r.crit <= RULES['gpu.mem_pct'].ceil)
  assert.ok(r.crit >= r.warn, 'crit 不能低于 warn')
})

test('util 类：用峰值而不是 P95，避免空闲机器算出永不触发的阈值', () => {
  // GPU 绝大多数时间 0%，偶尔冲 100%。
  // 若用 P95 推阈值会得到 0，等于永不告警；用峰值则贴近 100。
  const values = [...Array(99).fill(0), 100]
  const r = recommend('gpu.util', summarize(values))
  const st = summarize(values)
  assert.ok(st.p95 === 0, '这个样本的 P95 确实是 0')
  assert.ok(r.warn >= 90, `应贴近峰值而不是 P95，得到 ${r.warn}`)
  assert.ok(r.crit >= r.warn)
})

test('util 类：峰值低于地板时落到地板', () => {
  // GPU 全程只用到 30%
  const values = Array(100).fill(30)
  const r = recommend('gpu.util', summarize(values))
  assert.equal(r.warn, RULES['gpu.util'].floor, '峰值 30 低于地板 90，按地板')
  assert.ok(r.crit >= r.warn)
})

test('util 类：持续高位时阈值贴近峰值', () => {
  const values = Array(100).fill(99)
  const r = recommend('gpu.util', summarize(values))
  assert.ok(r.warn >= 95, `持续 99% 时 warn 应接近峰值，得到 ${r.warn}`)
  assert.ok(r.crit >= r.warn)
})

test('fault 类：基线为 0 时由地板决定', () => {
  const r = recommend('net.retrans_pct', summarize(Array(100).fill(0)))
  assert.equal(r.warn, RULES['net.retrans_pct'].floor)
  assert.ok(r.crit > r.warn)
})

test('fault 类：基线有值时按倍数放大', () => {
  const r = recommend('cpu.iowait', summarize(Array(8).fill(5).concat([6, 7, 8, 20])))
  assert.ok(r.warn >= RULES['cpu.iowait'].floor)
  assert.ok(r.crit > r.warn)
})

test('磁盘类用绝对阈值，不随分位数漂移', () => {
  const low = recommend('disk.used_pct', summarize(Array(10).fill(1).concat([2, 3])))
  const high = recommend('disk.used_pct', summarize(Array(10).fill(70).concat([75, 80])))
  assert.deepEqual({ w: low.warn, c: low.crit }, { w: high.warn, c: high.crit },
    '磁盘只涨不跌，阈值不应随当前使用率变化')
})

test('所有规则的推荐值都满足 crit >= warn 且在 [floor, ceil] 内', () => {
  const cases = [
    Array(100).fill(0),          // 全 0
    Array(100).fill(50),         // 中间
    Array(100).fill(99),         // 贴顶
    [...Array(99).fill(0), 100], // 偶发峰值
    Array.from({ length: 100 }, (_, i) => i), // 线性
  ]
  for (const [key, rule] of Object.entries(RULES)) {
    for (const values of cases) {
      const r = recommend(key, summarize(values))
      if (!r) continue
      assert.ok(r.crit >= r.warn, `${key} 在 ${values[0]} 场景下 crit(${r.crit}) < warn(${r.warn})`)
      assert.ok(r.warn >= rule.floor - 0.01, `${key} warn ${r.warn} 低于地板 ${rule.floor}`)
      assert.ok(r.warn <= rule.ceil + 0.01, `${key} warn ${r.warn} 高于上限 ${rule.ceil}`)
    }
  }
})

test('样本不足时不给推荐', () => {
  assert.equal(recommend('cpu.util', summarize([1, 2, 3])), null, '少于 10 个样本不推荐')
  assert.equal(recommend('unknown.metric', summarize(Array(100).fill(5))), null, '未知指标不推荐')
})

// ---------------- computeBaseline ----------------

async function makeDir(records) {
  const dir = await mkdtemp(join(tmpdir(), 'baseline-test-'))
  await mkdir(join(dir, 'metrics'), { recursive: true })
  const byDay = new Map()
  for (const r of records) {
    const day = new Date(r.ts_ms).toISOString().slice(0, 10)
    if (!byDay.has(day)) byDay.set(day, [])
    byDay.get(day).push(r)
  }
  for (const [day, rows] of byDay) {
    await writeFile(
      join(dir, 'metrics', `metrics-${day}.jsonl`),
      rows.map((r) => JSON.stringify(r)).join('\n') + '\n',
      'utf8',
    )
  }
  return dir
}

function rec(tsMs, cpuUtil, memUsed) {
  return {
    ts_ms: tsMs,
    ncpu: 4,
    cpu: { util: cpuUtil, iowait: 0, steal: 0 },
    load: { load1: 1 },
    mem: { used_pct: memUsed, swap_used_pct: 0 },
    psi: { memory: { avg10: 0 }, io: { avg10: 0 } },
    net: { tcp: { retrans_pct: 0 } },
    gpu: [],
    disks: [{ mount: '/', block_dev: 'sda', used_pct: 40, inode_pct: 3, total_bytes: 100, used_bytes: 40 }],
    disk_io: {},
  }
}

test('基线期未满时 ready=false 并给出还需多久', async () => {
  const now = Date.UTC(2026, 11, 2, 12, 0, 0)
  const records = Array.from({ length: 100 }, (_, i) => rec(now - (100 - i) * 60000, 10, 20))
  const dir = await makeDir(records)
  try {
    const b = await computeBaseline({ dataDir: dir, now })
    assert.equal(b.ready, false)
    assert.ok(b.reason.includes('还需积累'), b.reason)
    assert.ok(b.span_hours < BASELINE_MIN_HOURS)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('基线期满 24 小时且样本足够时 ready=true', async () => {
  const now = Date.UTC(2026, 11, 2, 12, 0, 0)
  // 25 小时，每 2 分钟一条 = 750 条
  const records = Array.from({ length: 750 }, (_, i) => rec(now - (750 - i) * 120000, 10, 20))
  const dir = await makeDir(records)
  try {
    const b = await computeBaseline({ dataDir: dir, now })
    assert.equal(b.ready, true, b.reason)
    assert.ok(b.samples >= BASELINE_MIN_SAMPLES)
    assert.ok(Object.keys(b.recommendations).length > 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('computeBaseline 标出与当前阈值不同的项', async () => {
  const now = Date.UTC(2026, 11, 2, 12, 0, 0)
  const records = Array.from({ length: 800 }, (_, i) => rec(now - (800 - i) * 120000, 2, 20))
  const dir = await makeDir(records)
  try {
    const b = await computeBaseline({
      dataDir: dir,
      now,
      currentThresholds: { 'cpu.util': { warn: 85, crit: 95 } },
    })
    const cpu = b.recommendations['cpu.util']
    assert.ok(cpu, '应有 cpu.util 推荐')
    assert.equal(cpu.changed, true, '推荐值 60 与当前 85 不同')
    assert.deepEqual(cpu.current, { warn: 85, crit: 95 })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('无数据目录时不崩', async () => {
  const b = await computeBaseline({ dataDir: '/nonexistent/xyz', now: Date.now() })
  assert.equal(b.ready, false)
  assert.equal(b.samples, 0)
  assert.deepEqual(b.recommendations, {})
})

test('坏行被跳过', async () => {
  const now = Date.UTC(2026, 11, 2, 12, 0, 0)
  const dir = await mkdtemp(join(tmpdir(), 'baseline-bad-'))
  await mkdir(join(dir, 'metrics'), { recursive: true })
  const day = new Date(now).toISOString().slice(0, 10)
  await writeFile(
    join(dir, 'metrics', `metrics-${day}.jsonl`),
    `{bad json}\n${JSON.stringify(rec(now - 60000, 10, 20))}\n\n`,
    'utf8',
  )
  try {
    const b = await computeBaseline({ dataDir: dir, now })
    assert.equal(b.samples, 1)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
