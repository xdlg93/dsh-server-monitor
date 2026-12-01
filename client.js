/**
 * dsh-server-monitor Client 半：侧边栏「服务器」入口 + 监控看板。
 *
 * 数据来自 Host 的 /api/dsh-server-monitor/*，每 30 秒刷新。
 * 用户可以在这里改阈值、选推送目标，改完立即生效。
 */
window.__ModuleLoader__.load({
  id: 'dsh-server-monitor',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const API = '/api/dsh-server-monitor'
    const REFRESH_MS = 30000

    const zh = {
      nav: '服务器',
      title: '服务器监控',
      subtitle: '每 {sec} 秒采集一次',
      refresh: '刷新',
      loading: '读取中…',
      noData: '还没有采集数据，首个采样点会在插件启动后约 2 秒内产生。',
      stale: '数据已 {min} 分钟未更新',
      error: '采集错误：{msg}',
      cpu: 'CPU',
      mem: '内存',
      gpu: 'GPU',
      disk: '磁盘',
      net: '网络',
      load: '负载',
      iowait: 'IO 等待',
      avail: '可用',
      swap: 'Swap',
      retrans: 'TCP 重传',
      cores: '核',
      topCpu: 'CPU 占用 TOP',
      topMem: '内存占用 TOP',
      topGpu: 'GPU 占用 TOP',
      service: '服务',
      type: '类型',
      value: '数值',
      incidents: '告警事件',
      noIncidents: '暂无告警事件',
      thresholds: '阈值设置',
      thresholdsHint: '修改后下一轮采集（≤{sec} 秒）生效。',
      warn: '告警',
      crit: '严重',
      save: '保存阈值',
      saving: '保存中…',
      saved: '已保存',
      saveFailed: '保存失败：{reason}',
      target: '推送目标',
      targetHint: '超阈值时通过 DSH-IM 推送到这里。需先安装 DSH-IM 插件并配置目标。',
      noTargets: '未检测到 DSH-IM 目标。请先安装 DSH-IM 插件，并在其设置页新建投递目标。',
      targetSaved: '推送目标已保存',
      targetFailed: '保存失败：{reason}',
      save: '保存',
      cause: '主因',
      updated: '更新于 {time}',
      pushLog: '最近推送',
      noPush: '暂无推送记录',
    }
    const en = {
      nav: 'Server',
      title: 'Server monitor',
      subtitle: 'Sampled every {sec} seconds',
      refresh: 'Refresh',
      loading: 'Loading…',
      noData: 'No sample yet. The first one appears about 2 seconds after the plugin starts.',
      stale: 'Data is {min} minutes old',
      error: 'Collection error: {msg}',
      cpu: 'CPU',
      mem: 'Memory',
      gpu: 'GPU',
      disk: 'Disks',
      net: 'Network',
      load: 'Load',
      iowait: 'IO wait',
      avail: 'available',
      swap: 'Swap',
      retrans: 'TCP retrans',
      cores: 'cores',
      topCpu: 'Top CPU',
      topMem: 'Top memory',
      topGpu: 'Top GPU',
      service: 'Service',
      type: 'Type',
      value: 'Value',
      incidents: 'Incidents',
      noIncidents: 'No incidents',
      thresholds: 'Thresholds',
      thresholdsHint: 'Changes apply on the next sample (within {sec} seconds).',
      warn: 'Warn',
      crit: 'Critical',
      save: 'Save thresholds',
      saving: 'Saving…',
      saved: 'Saved',
      saveFailed: 'Save failed: {reason}',
      target: 'Alert destination',
      targetHint: 'Threshold breaches are pushed here through DSH-IM. Install DSH-IM and configure a target first.',
      noTargets: 'No DSH-IM target found. Install the DSH-IM plugin and create a delivery target in its settings.',
      targetSaved: 'Alert destination saved',
      targetFailed: 'Save failed: {reason}',
      cause: 'Cause',
      updated: 'Updated {time}',
      pushLog: 'Recent pushes',
      noPush: 'No pushes yet',
    }

    const METRIC_LABELS = {
      'cpu.util': 'CPU 使用率', 'cpu.iowait': 'IO 等待', 'cpu.steal': 'CPU 被抢',
      'load.per_core': '负载/核', 'mem.used_pct': '内存使用率', 'mem.psi_some': '内存压力',
      'io.psi_some': 'IO 压力', 'swap.used_pct': 'Swap 使用率', 'net.retrans_pct': 'TCP 重传率',
      'gpu.util': 'GPU 利用率', 'gpu.mem_pct': 'GPU 显存', 'gpu.temp': 'GPU 温度',
      'gpu.power_pct': 'GPU 功耗', 'disk.used_pct': '磁盘使用率', 'disk.inode_pct': 'inode 使用率',
      'disk.io_util': '磁盘繁忙度', 'disk.io_await': '磁盘等待',
    }

    const S = {
      wrap: {
        display: 'flex', flexDirection: 'column', gap: '18px',
        padding: '20px 24px 48px', height: '100%', overflowY: 'auto',
        fontSize: '13px', color: 'var(--dsw-alias-text-primary, inherit)',
      },
      header: { display: 'flex', alignItems: 'baseline', gap: '10px', flexWrap: 'wrap' },
      h1: { margin: 0, fontSize: '17px', fontWeight: 600 },
      sub: { fontSize: '12px', opacity: 0.6 },
      row: { display: 'flex', gap: '12px', flexWrap: 'wrap' },
      card: {
        flex: '1 1 200px', minWidth: '170px',
        border: '1px solid var(--dsw-alias-border-subtle, rgba(128,128,128,.25))',
        borderRadius: '10px', padding: '12px 14px',
        background: 'var(--dsw-alias-bg-elevated, transparent)',
      },
      cardLabel: { fontSize: '12px', opacity: 0.6, marginBottom: '6px' },
      big: { fontSize: '22px', fontWeight: 600, lineHeight: 1.2 },
      small: { fontSize: '11px', opacity: 0.6, marginTop: '4px' },
      section: { display: 'flex', flexDirection: 'column', gap: '8px' },
      sectionTitle: { fontSize: '13px', fontWeight: 600, margin: '4px 0 0' },
      table: { width: '100%', borderCollapse: 'collapse', fontSize: '12px' },
      th: {
        textAlign: 'left', padding: '6px 8px', opacity: 0.6, fontWeight: 500,
        borderBottom: '1px solid var(--dsw-alias-border-subtle, rgba(128,128,128,.25))',
      },
      td: { padding: '6px 8px', borderBottom: '1px solid var(--dsw-alias-border-subtle, rgba(128,128,128,.12))' },
      btn: {
        padding: '5px 12px', borderRadius: '7px', fontSize: '12px', cursor: 'pointer',
        border: '1px solid var(--dsw-alias-border-subtle, rgba(128,128,128,.3))',
        background: 'var(--dsw-alias-bg-elevated, transparent)',
        color: 'inherit', fontFamily: 'inherit',
      },
      input: {
        width: '76px', padding: '3px 6px', borderRadius: '6px', fontSize: '12px',
        border: '1px solid var(--dsw-alias-border-subtle, rgba(128,128,128,.3))',
        background: 'transparent', color: 'inherit', fontFamily: 'inherit',
      },
      select: {
        padding: '5px 8px', borderRadius: '7px', fontSize: '12px', maxWidth: '340px',
        border: '1px solid var(--dsw-alias-border-subtle, rgba(128,128,128,.3))',
        background: 'transparent', color: 'inherit', fontFamily: 'inherit',
      },
      badge: (level) => ({
        display: 'inline-block', padding: '1px 7px', borderRadius: '999px', fontSize: '11px',
        background: level === 'critical' ? 'rgba(220,60,60,.16)' : 'rgba(230,150,30,.16)',
        color: level === 'critical' ? '#d64545' : '#c07f18',
      }),
      bar: { height: '4px', borderRadius: '2px', background: 'rgba(128,128,128,.2)', marginTop: '6px', overflow: 'hidden' },
      barFill: (pct, tone) => ({
        height: '100%', width: `${Math.min(100, Math.max(0, pct || 0))}%`,
        background: tone || 'var(--dsw-alias-accent, #4a7dff)',
      }),
      mono: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: '11px' },
      notice: {
        padding: '8px 12px', borderRadius: '8px', fontSize: '12px',
        background: 'rgba(230,150,30,.12)', color: '#c07f18',
      },
    }

    const fmt = (v, d = 1) => {
      if (v === null || v === undefined || Number.isNaN(v)) return '—'
      const n = Number(v)
      return d === 0 ? String(Math.round(n)) : n.toFixed(d)
    }

    function Card({ label, value, unit, detail, pct, tone }) {
      return h('div', { style: S.card },
        h('div', { style: S.cardLabel }, label),
        h('div', { style: S.big }, value,
          unit ? h('span', { style: { fontSize: '13px', opacity: 0.6 } }, ` ${unit}`) : null),
        pct !== undefined ? h('div', { style: S.bar }, h('div', { style: S.barFill(pct, tone) })) : null,
        detail ? h('div', { style: S.small }, detail) : null,
      )
    }

    function UnitTable({ title, rows, valueFn, t }) {
      if (!rows || rows.length === 0) return null
      return h('div', { style: S.section },
        h('div', { style: S.sectionTitle }, title),
        h('table', { style: S.table },
          h('thead', null, h('tr', null,
            h('th', { style: S.th }, t('service')),
            h('th', { style: S.th }, t('type')),
            h('th', { style: S.th }, t('value')),
          )),
          h('tbody', null, rows.map((u, i) => h('tr', { key: i },
            h('td', { style: S.td }, u.name, u.image ? h('div', { style: S.mono }, u.image) : null),
            h('td', { style: S.td }, u.type),
            h('td', { style: S.td }, valueFn(u)),
          ))),
        ),
      )
    }

    function TargetPicker({ targets, available, current, onSave, t }) {
      const [sel, setSel] = React.useState(current || '')
      const [status, setStatus] = React.useState('')
      React.useEffect(() => { setSel(current || '') }, [current])

      if (!available) {
        return h('div', { style: S.section },
          h('div', { style: S.sectionTitle }, t('target')),
          h('div', { style: S.notice }, t('noTargets')),
        )
      }
      return h('div', { style: S.section },
        h('div', { style: S.sectionTitle }, t('target')),
        h('div', { style: S.small }, t('targetHint')),
        h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } },
          h('select', {
            style: S.select,
            value: sel,
            onChange: (e) => { setSel(e.target.value); setStatus('') },
          },
          h('option', { value: '' }, '—'),
          targets.map((x) => h('option', {
            key: `${x.botId}:${x.targetId}`,
            value: `${x.botId}|${x.targetId}`,
          }, `${x.name || x.targetId}  (${x.channel})`)),
          ),
          h('button', {
            style: S.btn,
            onClick: async () => {
              const [botId, targetId] = sel ? sel.split('|') : ['', '']
              try {
                await onSave(botId, targetId)
                setStatus(t('targetSaved'))
              } catch (e) {
                setStatus(t('targetFailed', { reason: String(e?.message ?? e) }))
              }
            },
          }, t('save')),
          status ? h('span', { style: S.small }, status) : null,
        ),
      )
    }

    function ThresholdEditor({ thresholds, onSave, t, intervalSec }) {
      const [draft, setDraft] = React.useState({})
      const [status, setStatus] = React.useState('')
      React.useEffect(() => { setDraft(thresholds || {}) }, [thresholds])

      const set = (k, field, v) => {
        setDraft((d) => ({ ...d, [k]: { ...d[k], [field]: v === '' ? null : Number(v) } }))
        setStatus('')
      }

      return h('div', { style: S.section },
        h('div', { style: S.sectionTitle }, t('thresholds')),
        h('div', { style: S.small }, t('thresholdsHint', { sec: intervalSec })),
        h('table', { style: S.table },
          h('thead', null, h('tr', null,
            h('th', { style: S.th }, '指标'),
            h('th', { style: S.th }, t('warn')),
            h('th', { style: S.th }, t('crit')),
          )),
          h('tbody', null, Object.keys(draft).sort().map((k) => h('tr', { key: k },
            h('td', { style: S.td }, METRIC_LABELS[k] || k, h('div', { style: S.mono }, k)),
            h('td', { style: S.td }, h('input', {
              style: S.input, type: 'number', step: 'any',
              value: draft[k]?.warn ?? '',
              onChange: (e) => set(k, 'warn', e.target.value),
            })),
            h('td', { style: S.td }, h('input', {
              style: S.input, type: 'number', step: 'any',
              value: draft[k]?.crit ?? '',
              onChange: (e) => set(k, 'crit', e.target.value),
            })),
          ))),
        ),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } },
          h('button', {
            style: S.btn,
            onClick: async () => {
              setStatus(t('saving'))
              try {
                await onSave(draft)
                setStatus(t('saved'))
              } catch (e) {
                setStatus(t('saveFailed', { reason: String(e?.message ?? e) }))
              }
            },
          }, t('save')),
          status ? h('span', { style: S.small }, status) : null,
        ),
      )
    }

    function Panel({ t }) {
      const [data, setData] = React.useState(null)
      const [targets, setTargets] = React.useState({ available: false, targets: [] })
      const [tick, setTick] = React.useState(0)
      const [loadError, setLoadError] = React.useState('')

      React.useEffect(() => {
        let alive = true
        async function load() {
          try {
            const r = await fetch(`${API}/summary`, { credentials: 'same-origin' })
            if (!r.ok) throw new Error(`HTTP ${r.status}`)
            const d = await r.json()
            if (alive) { setData(d); setLoadError('') }
          } catch (e) {
            if (alive) setLoadError(String(e?.message ?? e))
          }
        }
        load()
        const id = setInterval(load, REFRESH_MS)
        return () => { alive = false; clearInterval(id) }
      }, [tick])

      React.useEffect(() => {
        let alive = true
        fetch(`${API}/targets`, { credentials: 'same-origin' })
          .then((r) => r.json())
          .then((d) => { if (alive) setTargets(d) })
          .catch(() => {})
        return () => { alive = false }
      }, [tick])

      const saveThresholds = async (thresholds) => {
        const r = await fetch(`${API}/thresholds`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ thresholds }),
        })
        const d = await r.json()
        if (!r.ok) throw new Error(d?.error || `HTTP ${r.status}`)
        setTick((x) => x + 1)
      }

      if (loadError && !data) {
        return h('div', { style: S.wrap }, h('div', { style: S.sub }, `${t('loading')} ${loadError}`))
      }
      if (!data) return h('div', { style: S.wrap }, h('div', { style: S.sub }, t('loading')))
      if (!data.ok) {
        return h('div', { style: S.wrap },
          h('div', { style: S.h1 }, t('title')),
          h('div', { style: S.small }, t('noData')),
          data.error ? h('div', { style: S.notice }, t('error', { msg: data.error })) : null,
        )
      }

      const rec = data.record
      const cpu = rec.cpu || {}
      const mem = rec.mem || {}
      const tcp = rec.net?.tcp || {}
      const gpus = rec.gpu || []
      const intervalSec = data.interval_seconds || 60
      const ageMin = rec.ts_ms ? (Date.now() - rec.ts_ms) / 60000 : null
      const stale = ageMin !== null && ageMin > (intervalSec * 3) / 60
      const currentTarget = data.alert?.botId && data.alert?.targetId
        ? `${data.alert.botId}|${data.alert.targetId}` : ''

      const saveTarget = async (botId, targetId) => {
        const r = await fetch(`${API}/config`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ botId, targetId }),
        })
        const d = await r.json()
        if (!r.ok) throw new Error(d?.error || `HTTP ${r.status}`)
        setTick((x) => x + 1)
      }

      return h('div', { style: S.wrap },
        h('div', { style: S.header },
          h('div', { style: S.h1 }, t('title')),
          h('div', { style: S.sub }, t('subtitle', { sec: intervalSec })),
          h('div', { style: S.sub }, `${rec.host} · ${rec.ncpu} ${t('cores')}`),
          h('button', {
            style: { ...S.btn, marginLeft: 'auto' },
            onClick: () => setTick((x) => x + 1),
          }, t('refresh')),
        ),
        stale ? h('div', { style: S.notice }, t('stale', { min: fmt(ageMin, 0) })) : null,
        data.error ? h('div', { style: S.notice }, t('error', { msg: data.error })) : null,

        h('div', { style: S.row },
          h(Card, {
            label: t('cpu'), value: fmt(cpu.util, 1), unit: '%', pct: cpu.util,
            detail: `${t('iowait')} ${fmt(cpu.iowait, 1)}% · ${t('load')} ${fmt(rec.load?.load1, 2)}`,
          }),
          h(Card, {
            label: t('mem'), value: fmt(mem.used_pct, 1), unit: '%', pct: mem.used_pct,
            detail: `${t('avail')} ${fmt((mem.avail || 0) / 2 ** 30, 0)} GiB`
              + (mem.swap_used_pct !== null && mem.swap_used_pct !== undefined
                ? ` · ${t('swap')} ${fmt(mem.swap_used_pct, 0)}%` : ''),
          }),
          h(Card, {
            label: t('net'), value: fmt(tcp.retrans_pct, 2), unit: '%',
            pct: tcp.retrans_pct ? Math.min(100, tcp.retrans_pct * 20) : 0,
            detail: `${t('retrans')} · ${tcp.curr_estab ?? '—'} conn`,
          }),
        ),

        gpus.length > 0 ? h('div', { style: S.section },
          h('div', { style: S.sectionTitle }, t('gpu')),
          h('div', { style: S.row }, gpus.map((g) => h(Card, {
            key: g.index,
            label: `GPU ${g.index}`,
            value: fmt(g.mem_used_pct, 1), unit: '%',
            pct: g.mem_used_pct,
            detail: `util ${fmt(g.util_pct, 0)}% · ${fmt(g.temp_c, 0)}°C · ${fmt(g.power_w, 0)}W`,
          }))),
        ) : null,

        h('div', { style: S.section },
          h('div', { style: S.sectionTitle }, t('disk')),
          h('div', { style: S.row }, (rec.disks || []).filter((d) => d.used_pct !== null).map((d) => h(Card, {
            key: d.mount,
            label: d.mount,
            value: fmt(d.used_pct, 1), unit: '%',
            pct: d.used_pct,
            tone: d.used_pct > 85 ? '#d64545' : d.used_pct > 70 ? '#c07f18' : undefined,
            detail: `inode ${d.inode_pct === null ? '—' : fmt(d.inode_pct, 1) + '%'}`,
          }))),
        ),

        h(UnitTable, {
          title: t('topCpu'), rows: rec.attr?.cpu_units,
          valueFn: (u) => `${fmt(u.cpu_cores, 2)} ${t('cores')}`, t,
        }),
        h(UnitTable, {
          title: t('topMem'), rows: rec.attr?.mem_units,
          valueFn: (u) => `${fmt((u.mem_bytes || 0) / 2 ** 30, 1)} GiB`, t,
        }),
        h(UnitTable, {
          title: t('topGpu'), rows: rec.attr?.gpu_units,
          valueFn: (u) => `${fmt((u.gpu_mem_mb || 0) / 1024, 1)} GiB`, t,
        }),

        h('div', { style: S.section },
          h('div', { style: S.sectionTitle }, t('incidents')),
          (data.push_log || []).length === 0
            ? h('div', { style: S.small }, t('noPush'))
            : h('table', { style: S.table },
              h('thead', null, h('tr', null,
                h('th', { style: S.th }, '时间'),
                h('th', { style: S.th }, '指标'),
                h('th', { style: S.th }, '结果'),
              )),
              h('tbody', null, [...(data.push_log || [])].reverse().map((p, i) => h('tr', { key: i },
                h('td', { style: S.td }, String(p.at || '').replace('T', ' ').slice(5, 16)),
                h('td', { style: S.td }, (p.alerts || []).join(', ')),
                h('td', { style: S.td }, p.status + (p.reason ? ` (${p.reason})` : '')),
              ))),
            ),
        ),

        h(TargetPicker, {
          targets: targets.targets || [],
          available: Boolean(targets.available),
          current: currentTarget,
          onSave: saveTarget,
          t,
        }),

        h(ThresholdEditor, {
          thresholds: data.thresholds,
          onSave: saveThresholds,
          t,
          intervalSec,
        }),

        h('div', { style: S.small }, t('updated', {
          time: String(rec.ts || '').replace('T', ' ').slice(5, 19),
        })),
      )
    }

    function NavButton({ onClick, active, label }) {
      return h('button', {
        onClick, title: label, 'aria-label': label,
        style: {
          width: '100%', height: '32px', borderRadius: '8px', cursor: 'pointer',
          border: 'none',
          background: active ? 'var(--dsw-alias-bg-selected, rgba(128,128,128,.16))' : 'transparent',
          color: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontFamily: 'inherit', fontSize: '15px',
        },
      }, '🖥')
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register('server-monitor', { zh, en }), 'dsh-server-monitor: locale')
        const t = ctx.locale.bind('server-monitor')

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: 'dsh-server-monitor',
          order: 60,
          label: () => t('nav'),
        }, NavButton))

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: 'dsh-server-monitor',
          inject: () => ({ t }),
        }, Panel))
      },
    }
  },
})
