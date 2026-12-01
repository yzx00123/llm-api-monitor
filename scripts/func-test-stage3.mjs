// 功能测试 Stage 3: 数据与真实链路（测延迟真实调用 / 报表 IPC 形状 / 账单页交互 /
// MiMo 账单未登录提示 / Agent 导出弹窗 / 未知厂商识别弹窗 / 密钥标签往返 / 卡片检测按钮）
// 每个场景独立 try/catch，单场景失败不中断其余；脚本结束时把密钥表与标签还原。
import { Cdp, Checker } from './cdp.mjs'
import path from 'node:path'

const SHOT_DIR = path.join(process.env.TEMP || '.', 'audit-shots')
const c = await Cdp.connect(9333)
const ck = new Checker('Stage3 数据与真实链路')
const errors = []

await c.send('Runtime.enable')
await c.send('Page.enable')
await c.send('Page.reload', { ignoreCache: false })
await new Promise((r) => setTimeout(r, 2500))
await c.waitFor(`document.querySelectorAll('.nav-btn').length >= 5`, 10000)

const origOnMsg = c.ws.onmessage
c.ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data)
  if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails
    errors.push((d.exception?.description || d.text || 'unknown').slice(0, 400))
  }
  origOnMsg.call(c.ws, ev)
}

// 开工前快照，任何场景失败都要还原
const start = await c.eval(`(async () => ({
  keys: await window.electronAPI.getKeys(),
  labels: await window.electronAPI.getKeyLabels(),
  settings: await window.electronAPI.getSettings()
}))()`)

const scenario = async (name, fn) => {
  try {
    await fn()
    console.log(`  [ok] ${name}`)
  } catch (e) {
    ck.ok(false, name, String(e.message || e).slice(0, 300))
    console.log(`  [FAIL] ${name}: ${String(e.message || e).slice(0, 200)}`)
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const nav = async (text) => {
  await c.clickText('.nav-btn', text)
  await sleep(700)
}

const openSettingsTab = async (tab) => {
  await nav('设置')
  await c.waitFor(`document.body.innerText.includes('设置')`, 5000)
  await c.clickText('button', tab)
  await sleep(700)
}

const shot = (name) => c.screenshot(path.join(SHOT_DIR, `${name}.png`))

try {
  // ===== S3-1 测延迟页: 结构 =====
  await scenario('测延迟 页面结构（探测参数/供应商/模型列表）', async () => {
    await openSettingsTab('测延迟')
    const info = await c.eval(`
      (() => {
        const t = document.body.innerText
        const sel = [...document.querySelectorAll('select')].find(s => [...s.options].some(o => (o.text||'').includes('key）')))
        const num = document.querySelector('input[type=number]')
        return {
          hasProbeText: t.includes('探测文本'),
          probeTextHead: (document.querySelector('textarea')?.value || '').slice(0, 20),
          maxTokens: num ? num.value : null,
          providerOpts: sel ? [...sel.options].map(o => (o.text||'').trim()).filter(Boolean) : [],
          hasModelList: /模型列表接口返回\\s*\\d+\\s*个/.test(t),
          hasRunBtn: [...document.querySelectorAll('button')].some(b => (b.innerText || '').includes('立即测试'))
        }
      })()`)
    ck.ok(info.hasProbeText, '有「探测文本」参数区')
    ck.ok(info.probeTextHead.length > 0, `探测文本有默认值 (${info.probeTextHead})`)
    ck.ok(Number(info.maxTokens) > 0, `max_tokens 有值 (${info.maxTokens})`)
    ck.ok(info.providerOpts.length >= 3, `供应商下拉 ≥3 家 (${info.providerOpts.join(' / ')})`)
    ck.ok(info.hasModelList, '模型列表已加载（「模型列表接口返回 N 个」）')
    ck.ok(info.hasRunBtn, '有「⚡ 立即测试」按钮')
    await shot('10-latency-tab')
  })

  // ===== S3-2 测延迟页: 保存参数往返 =====
  await scenario('测延迟 保存 max_tokens 并持久化', async () => {
    await openSettingsTab('测延迟')
    const changed = await c.eval(`
      (() => {
        const num = document.querySelector('input[type=number]')
        if (!num) return false
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
        setter.call(num, '48')
        num.dispatchEvent(new Event('input', { bubbles: true }))
        return true
      })()`)
    ck.ok(changed, '找到 max_tokens 输入框')
    await c.clickText('button', '保存测延迟设置')
    await sleep(1200)
    const s = await c.eval(`window.electronAPI.getSettings()`)
    ck.eq(s.probeMaxTokens, 48, 'settings.probeMaxTokens=48 已落盘')
    // 还原
    await c.eval(`
      (async () => {
        const num = document.querySelector('input[type=number]')
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
        setter.call(num, String(${start.settings.probeMaxTokens || 64}))
        num.dispatchEvent(new Event('input', { bubbles: true }))
        return true
      })()`)
    await c.clickText('button', '保存测延迟设置')
    await sleep(900)
    const s2 = await c.eval(`window.electronAPI.getSettings()`)
    ck.eq(s2.probeMaxTokens, start.settings.probeMaxTokens || 64, 'max_tokens 已还原')
  })

  // ===== S3-3 测延迟页: 真实调用（网络链路）=====
  await scenario('测延迟 真实调用产生会话记录', async () => {
    await openSettingsTab('测延迟')
    // 选 DeepSeek（有 1 把 key），模型用厂商默认（deepseek-chat 内置）
    const picked = await c.eval(`
      (() => {
        const sel = [...document.querySelectorAll('select')].find(s => [...s.options].some(o => (o.text||'').includes('key）')))
        if (!sel) return null
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
        const opt = [...sel.options].find(o => (o.text||'').includes('DeepSeek'))
        if (!opt) return null
        setter.call(sel, opt.value)
        sel.dispatchEvent(new Event('change', { bubbles: true }))
        return opt.text.trim()
      })()`)
    ck.ok(!!picked, `已选中厂商 (${picked})`)
    await sleep(800)
    await c.clickText('button', '立即测试')
    // 真实网络调用：最多等 45 秒出现记录
    const ok = await c
      .waitFor(`!document.body.innerText.includes('尚无测试记录')`, 45000)
      .then(() => true)
      .catch(() => false)
    ck.ok(ok, '「本次会话记录」出现条目（探针链路跑通）')
    const record = await c.eval(`
      (() => {
        const t = document.body.innerText
        const i = t.indexOf('本次会话记录')
        return i >= 0 ? t.slice(i, i + 300).replace(/\\n+/g, ' | ') : ''
      })()`)
    console.log(`      记录: ${record.slice(0, 220)}`)
    ck.ok(!/尚无测试记录/.test(record), '记录区不再是空态')
    await shot('11-latency-result')
  })

  // ===== S3-4 报表 IPC 数据形状 =====
  await scenario('报表 IPC 数据结构正确', async () => {
    const r = await c.eval(`
      (async () => {
        const daily = await window.electronAPI.getDailyReport(30)
        const usage = await window.electronAPI.getUsageReport(30)
        const token = await window.electronAPI.getTokenReport(30)
        return { daily, usage, token }
      })()`)
    const d = r.daily || {}
    ck.ok(typeof d.sampleCount === 'number', `daily.sampleCount 是数字 (${d.sampleCount})`)
    ck.ok(Array.isArray(d.days), 'daily.days 是数组')
    ck.ok(Array.isArray(d.providerTotals), 'daily.providerTotals 是数组')
    ck.ok(d.totals && typeof d.totals.month === 'number', `daily.totals.month 是数字 (${d.totals?.month})`)
    // 合计一致性: providerTotals 之和 ≈ totals.all
    const sum = (d.providerTotals || []).reduce((n, p) => n + (p.amount || 0), 0)
    ck.ok(Math.abs(sum - (d.totals?.all || 0)) < 0.05, `providerTotals 之和≈totals.all (${sum.toFixed(2)} vs ${d.totals?.all})`)
    // days 升序且 date 形如 YYYY-MM-DD
    const badOrder = (d.days || []).some((row, i, arr) => i > 0 && row.date < arr[i - 1].date)
    ck.ok(!badOrder, 'daily.days 日期升序')
    ck.ok((d.days || []).every((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.date)), 'daily.days 日期格式 YYYY-MM-DD')
    const u = r.usage || {}
    ck.ok(typeof u.available === 'boolean', `usage.available 是布尔 (${u.available})`)
    ck.ok(typeof u.todayToken === 'number' && u.todayToken >= 0, `usage.todayToken 非负 (${u.todayToken})`)
    const tk = r.token || {}
    ck.ok(typeof tk.allToken === 'number' && tk.allToken >= 0, `token.allToken 非负 (${tk.allToken})`)
    const tokenSum = (tk.providerTotals || []).reduce((n, p) => n + (p.total || 0), 0)
    ck.ok(Math.abs(tokenSum - tk.allToken) / Math.max(tk.allToken, 1) < 0.01, `token.providerTotals 之和≈allToken (${tokenSum} vs ${tk.allToken})`)
  })

  // ===== S3-5 账单页: 区间/图表切换 + 三大区块渲染 =====
  await scenario('账单页 区间切换与图表切换', async () => {
    await nav('账单')
    await c.waitFor(`document.body.innerText.includes('消费账单')`, 8000)
    const readTotals = () =>
      c.eval(`
        (() => {
          const t = document.body.innerText
          const m = t.match(/累计[\\s\\S]{0,20}?([\\d,]+\\.\\d{2})\\s*元/)
          return { all: m ? m[1] : null, hasMiMoBlock: t.includes('MiMo 控制台用量'), hasBillBlock: t.includes('小米 MiMo 历史账单'), hasBailian: t.includes('百炼') }
        })()`)
    const t30 = await readTotals()
    ck.ok(!!t30.all, `近30天 累计金额可读 (${t30.all})`)
    ck.ok(t30.hasMiMoBlock, '有「MiMo 控制台用量」区块')
    ck.ok(t30.hasBillBlock, '有「小米 MiMo 历史账单」区块')
    // 百炼额度面板只在有 qwen 密钥时渲染（没密钥查不了额度，隐藏是设计）
    const qwenCount = await c.eval(`(async () => { const k = await window.electronAPI.getKeys(); return (k.qwen || []).length })()`)
    ck.eq(t30.hasBailian, qwenCount > 0, qwenCount > 0 ? '有百炼密钥时显示百炼额度区块' : '无百炼(qwen)密钥时隐藏百炼额度区块（设计如此）')
    // 区间切换（不改变数据，但页面要重算不报错）
    for (const label of ['近 7 天', '近 90 天', '近 30 天']) {
      await c.clickText('button', label)
      await sleep(600)
    }
    const t30b = await readTotals()
    ck.eq(t30b.all, t30.all, '切回近30天后累计金额一致')
    // 图表切换
    for (const label of ['柱状图', '树状图', '折线图']) {
      await c.clickText('button', label)
      await sleep(500)
      const hasChart = await c.eval(`document.querySelectorAll('svg').length > 0`)
      ck.ok(hasChart, `「${label}」渲染出图表`)
    }
    await shot('12-report')
  })

  // ===== S3-6 MiMo 账单: 未登录点导入 =====
  await scenario('MiMo 账单 未登录导入给出登录提示', async () => {
    await nav('账单')
    await c.waitFor(`document.body.innerText.includes('小米 MiMo 历史账单')`, 8000)
    await c.clickText('button', '导入最近 18 个月')
    // 面板把错误渲染成 .bailian-message.err（不是全局 .error-msg）
    let shown = ''
    const t0 = Date.now()
    while (Date.now() - t0 < 20000) {
      shown = await c.eval(`
        (() => {
          const els = [...document.querySelectorAll('.bailian-message, .error-msg, .success-msg')]
          return els.map((e) => e.innerText).filter(Boolean).join(' | ')
        })()`)
      if (shown) break
      await sleep(400)
    }
    console.log(`      提示: ${shown.slice(0, 200)}`)
    ck.ok(/登录|控制台/.test(shown), '未登录导入时提示需要先登录控制台')
  })

  // ===== S3-7 Agent 导出弹窗 =====
  await scenario('Agent 导出弹窗 检测目标与预览', async () => {
    await nav('仪表盘')
    await c.waitFor(`document.querySelectorAll('.card').length > 0`, 8000)
    const opened = await c.eval(`
      (() => {
        const b = document.querySelector('.box-action[title="导出到 Agent"]')
        if (!b) return false
        b.click()
        return true
      })()`)
    ck.ok(opened, '卡片上有「导出到 Agent」按钮并已点击')
    await sleep(1500)
    const modal = await c.eval(`
      (() => {
        const t = document.body.innerText
        const m = document.querySelector('.modal, .export-modal, [class*=modal]')
        return {
          hasModal: !!m,
          text: m ? (m.innerText || '').replace(/\\n+/g, ' | ').slice(0, 600) : '',
          hasTargetList: /Claude Code|Codex|Gemini|Kimi|Cursor|MiMo|DeepSeek/.test(t),
          hasWriteBtn: [...document.querySelectorAll('button')].some((b) => /写入|导出/.test(b.innerText || ''))
        }
      })()`)
    ck.ok(modal.hasModal, '导出弹窗已打开')
    ck.ok(modal.hasTargetList, '弹窗里列出 Agent 目标')
    ck.ok(modal.hasWriteBtn, '弹窗里有写入/导出按钮')
    console.log(`      弹窗: ${modal.text.slice(0, 260)}`)
    await shot('13-agent-modal')
    // 关闭（取消/×）
    const closed = await c.eval(`
      (() => {
        const btns = [...document.querySelectorAll('.modal button, [class*=modal] button')]
        const b = btns.find((x) => /取消|关闭|完成|×/.test(x.innerText || '') || x.className.includes('close'))
        if (b) { b.click(); return true }
        return false
      })()`)
    ck.ok(closed, '弹窗可关闭（有取消/关闭按钮）')
    await sleep(600)
    const gone = await c.eval(`document.querySelectorAll('.modal, .export-modal').length === 0`)
    ck.ok(gone, '关闭后弹窗消失')
  })

  // ===== S3-8 未知厂商识别弹窗（导入未知 key 不落库）=====
  await scenario('未知厂商 key 走识别弹窗且不静默入库', async () => {
    await nav('密钥管理')
    await c.waitFor(`document.querySelector('textarea') !== null`, 8000)
    await c.eval(`
      (() => {
        const ta = document.querySelector('textarea')
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
        setter.call(ta, 'sk-totally-unknown-audit-999888')
        ta.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)
    await c.clickText('button', '导入密钥')
    await sleep(2000)
    const res = await c.eval(`
      (async () => {
        const keys = await window.electronAPI.getKeys()
        const flat = Object.values(keys).flat()
        const modalText = [...document.querySelectorAll('.modal, [class*=modal]')].map((m) => (m.innerText || '').replace(/\\n+/g, ' | ')).join(' || ')
        return {
          landed: flat.some((k) => k.includes('audit-999888')),
          count: flat.length,
          modalText: modalText.slice(0, 500),
          msg: [...document.querySelectorAll('.error-msg, .success-msg')].map((e) => e.innerText).join(' | ')
        }
      })()`)
    console.log(`      识别结果: modal=${res.modalText ? 'yes' : 'no'} msg=${res.msg.slice(0, 120)}`)
    ck.ok(/识别|未知|厂商/.test(res.modalText) || /识别|未知|厂商/.test(res.msg), '给出「识别不出厂商」相关提示')
    ck.ok(!res.landed, '未知 key 没有被静默入库')
    ck.eq(res.count, Object.values(start.keys).flat().length, '密钥总数未变')
    // 关闭弹窗
    await c.eval(`
      (() => {
        const btns = [...document.querySelectorAll('.modal button, [class*=modal] button')]
        const b = btns.find((x) => /取消|关闭|×/.test(x.innerText || ''))
        if (b) b.click()
      })()`)
    await sleep(500)
  })

  // ===== S3-9 密钥标签往返（IPC + 渲染层刷新）=====
  await scenario('密钥标签写入后界面显示、可还原', async () => {
    const firstKey = (start.keys.deepseek || [])[0] || Object.values(start.keys).flat()[0]
    ck.ok(!!firstKey, '取到一把已有 key')
    const oldLabel = (start.labels || {})[firstKey] || ''
    await c.eval(`window.electronAPI.setKeyLabel(${JSON.stringify(firstKey)}, '审计临时标签')`)
    await c.send('Page.reload', { ignoreCache: false })
    await sleep(2500)
    await c.waitFor(`document.querySelectorAll('.nav-btn').length >= 5`, 10000)
    await nav('密钥管理')
    await c.waitFor(`document.querySelector('.key-chip-label') !== null`, 8000)
    const shown = await c.eval(`[...document.querySelectorAll('.key-chip-label')].map((e) => e.innerText)`)
    ck.ok(shown.includes('审计临时标签'), `界面显示新标签 (${shown.join(',')})`)
    await c.eval(`window.electronAPI.setKeyLabel(${JSON.stringify(firstKey)}, ${JSON.stringify(oldLabel)})`)
    await c.send('Page.reload', { ignoreCache: false })
    await sleep(2500)
    await c.waitFor(`document.querySelectorAll('.nav-btn').length >= 5`, 10000)
    const after = await c.eval(`window.electronAPI.getKeyLabels()`)
    ck.eq(after[firstKey] || '', oldLabel, '标签已还原')
  })

  // ===== S3-10 单条检测链路（卡片「检测」按钮 → checkNow → 探针）=====
  // 说明: 卡片上那个「检测」按钮只在「这条密钥完全没有状态」时才渲染，而新加的
  // 密钥会立刻拿到状态，所以按钮在真实使用里几乎不可达 —— 这里直接测它背后的
  // IPC 链路（checkNow）+ 状态回推，等价于点击后的行为。
  await scenario('单条 checkNow 触发真实检测并回推状态', async () => {
    await nav('仪表盘')
    await c.waitFor(`document.querySelectorAll('.card').length > 0`, 8000)
    const before = await c.eval(`window.electronAPI.getStatuses()`)
    const target = Object.keys(before || {}).find((k) => (before[k] || {}).lastChecked)
    ck.ok(!!target, `取到一个已有状态的条目 (${target})`)
    const [pid, idxStr] = target.split('#')
    const r = await c.eval(`window.electronAPI.checkNow(${JSON.stringify(pid)}, ${Number(idxStr)})`)
    ck.ok(r === undefined || typeof r === 'object' || r === true, 'checkNow 调用成功返回')
    const t0 = Date.now()
    let changed = false
    while (Date.now() - t0 < 40000) {
      const now = await c.eval(`window.electronAPI.getStatuses()`)
      const nowRow = (now || {})[target] || {}
      if ((nowRow.lastChecked || 0) > ((before[target] || {}).lastChecked || 0)) {
        changed = true
        break
      }
      await sleep(1200)
    }
    ck.ok(changed, '检测后该条目 lastChecked 前进（探针真的跑了）')
  })
} finally {
  // 还原密钥表 + 标签 + 设置（任何中途失败都不留痕）
  await c
    .eval(`(async () => {
      await window.electronAPI.setKeys(${JSON.stringify(start.keys)})
      for (const [k, v] of Object.entries(${JSON.stringify(start.labels)})) {
        await window.electronAPI.setKeyLabel(k, v)
      }
      await window.electronAPI.updateSettings({ probeMaxTokens: ${start.settings.probeMaxTokens || 64} })
      return true
    })()`)
    .catch((e) => console.log('还原失败: ' + e.message))
  // 检测按钮场景会先停监测，这里按开工时的状态恢复
  if (start.settings.enabled !== false) {
    const ids = Object.keys(start.keys).filter((k) => (start.keys[k] || []).length > 0)
    await c
      .eval(`window.electronAPI.startMonitoring(${JSON.stringify(ids)}, ${start.settings.intervalMs || 300000})`)
      .catch((e) => console.log('恢复监测失败: ' + e.message))
  }
  await sleep(800)
  const keysNow = await c.eval(`window.electronAPI.getKeys()`).catch(() => null)
  const countNow = keysNow ? Object.values(keysNow).flat().length : -1
  const countStart = Object.values(start.keys).flat().length
  console.log(`\n密钥还原: ${countNow}/${countStart}`)
  const report = ck.report()
  if (errors.length) {
    console.log(`\n页面异常 ${errors.length} 条:`)
    for (const e of errors.slice(0, 5)) console.log('  - ' + e)
  } else {
    console.log('\n页面异常: 无')
  }
  console.log(`截图目录: ${SHOT_DIR}`)
  c.close()
}
