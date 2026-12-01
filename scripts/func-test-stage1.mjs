// 功能测试 Stage 1: 导航遍历 + 渲染断言 + 页面错误收集 + 截图
// 用法: node scripts/func-test-stage1.mjs
import { Cdp, Checker } from './cdp.mjs'
import fs from 'node:fs'
import path from 'node:path'

const SHOT_DIR = path.join(process.env.TEMP || '.', 'audit-shots')
fs.mkdirSync(SHOT_DIR, { recursive: true })

const c = await Cdp.connect(9333)
const errors = []
const consoleErrs = []
const ck = new Checker('Stage1 导航与渲染')

// 收集页面错误
await c.send('Runtime.enable')
await c.send('Page.enable')
const origOnMsg = c.ws.onmessage
c.ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data)
  if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails
    errors.push((d.exception?.description || d.text || 'unknown').slice(0, 300))
  }
  if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type)) {
    const txt = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ')
    if (msg.params.type === 'error') consoleErrs.push(txt.slice(0, 300))
  }
  origOnMsg.call(c.ws, ev)
}

const shot = async (name) => {
  const p = path.join(SHOT_DIR, `${name}.png`)
  await c.screenshot(p)
  return p
}

try {
  // ===== 仪表盘 =====
  await c.waitFor(`document.querySelectorAll('.nav-btn').length >= 5`, 8000)
  const navCount = await c.eval(`document.querySelectorAll('.nav-btn').length`)
  ck.eq(navCount, 5, '导航 5 个按钮')

  const stats = await c.eval(`
    (() => {
      const h = document.querySelector('header')
      return (h ? h.innerText : '').replace(/\\n+/g, ' | ').slice(0, 300)
    })()`)
  ck.ok(stats.length > 0, '仪表盘头部有统计内容', stats)

  const cardCount = await c.eval(`document.querySelectorAll('.box, [class*=box-]').length`)
  ck.ok(cardCount >= 10, `供应商卡片渲染 >=10 (实际 ${cardCount})`)

  // 卡片徽标不重叠: box-left 与右侧余额徽标的水平关系
  const overlap = await c.eval(`
    (() => {
      const bad = []
      for (const card of document.querySelectorAll('[class*=provider-box], .box')) {
        const left = card.querySelector('.box-left')
        const right = card.querySelector('.box-right, .box-balance, [class*=balance]')
        if (!left || !right) continue
        const l = left.getBoundingClientRect(), r = right.getBoundingClientRect()
        if (l.width > 0 && r.width > 0 && l.right > r.left + 1) {
          bad.push((card.innerText||'').split('\\n')[0].slice(0,40))
        }
      }
      return bad
    })()`)
  ck.eq(overlap, [], '卡片左侧徽标组与余额徽标无重叠')

  // 停止/开始按钮状态
  const stopBtn = await c.exists('.btn-stop')
  const startBtn = await c.exists('.btn-start')
  ck.ok(stopBtn || startBtn, '有开始/停止按钮', `stop=${stopBtn} start=${startBtn}`)
  await shot('01-dashboard')

  // ===== 密钥管理 =====
  await c.clickText('.nav-btn', '密钥管理')
  await c.waitFor(`document.querySelector('input.file-input') !== null`, 8000)
  const keyRows = await c.eval(`
    (() => {
      const t = document.body.innerText
      return {
        hasImport: !!document.querySelector('input.file-input'),
        badge: (t.match(/(\\d+)\\s*把密钥|密钥\\s*(\\d+)/) || [])[0] || '',
        snippet: t.slice(0, 200).replace(/\\n+/g, ' | ')
      }
    })()`)
  ck.ok(keyRows.hasImport, '密钥管理有文件导入 input')
  await shot('02-keys')

  // ===== 供应商 =====
  await c.clickText('.nav-btn', '供应商')
  await c.waitFor(`document.body.innerText.includes('供应商')`, 5000)
  const provInfo = await c.eval(`
    (() => {
      const t = document.body.innerText
      return { custom: t.includes('自定义') || t.includes('中转'), len: t.length }
    })()`)
  ck.ok(provInfo.len > 200, '供应商页有内容')
  await shot('03-providers')

  // ===== 账单 =====
  await c.clickText('.nav-btn', '账单')
  await c.waitFor(`document.body.innerText.includes('账单') || document.body.innerText.includes('小米')`, 8000)
  const billInfo = await c.eval(`
    (() => {
      const t = document.body.innerText
      return {
        hasMimo: t.includes('小米') || t.includes('MiMo'),
        hasBailian: t.includes('百炼') || t.includes('阿里'),
        snippet: t.slice(0, 300).replace(/\\n+/g, ' | ')
      }
    })()`)
  ck.ok(billInfo.hasMimo || billInfo.hasBailian, '账单页含小米/百炼面板', billInfo.snippet)
  await shot('04-bill')

  // ===== 设置 =====
  await c.clickText('.nav-btn', '设置')
  await c.waitFor(`document.body.innerText.includes('主题') || document.body.innerText.includes('设置')`, 8000)
  const setInfo = await c.eval(`
    (() => {
      const t = document.body.innerText
      return {
        hasSubTabs: t.includes('外观') && t.includes('关于') && t.includes('测延迟'),
        hasAutoStart: t.includes('打开软件自动开启监测'),
        hasTray: t.includes('最小化到托盘'),
        hasIntervalSelect: !!document.querySelector('select.interval-select'),
        snippet: t.slice(0, 300).replace(/\\n+/g, ' | ')
      }
    })()`)
  ck.ok(setInfo.hasSubTabs, '设置页有子标签(外观/测延迟/关于)')
  ck.ok(setInfo.hasAutoStart, '设置页有自动启动开关')
  ck.ok(setInfo.hasTray, '设置页有托盘设置')
  ck.ok(setInfo.hasIntervalSelect, '头部有间隔下拉')
  await shot('05-settings')

  // ===== 回仪表盘 =====
  await c.clickText('.nav-btn', '仪表盘')
  await c.waitFor(`!!(document.querySelector('.btn-stop') || document.querySelector('.btn-start'))`, 8000)
  ck.ok(true, '可返回仪表盘')

  // ===== 错误汇总 =====
  ck.eq(errors, [], '无未捕获页面异常')
  ck.eq(consoleErrs, [], '无 console.error')
} finally {
  c.close()
}

const pass = ck.report()
console.log('\n页面异常:', errors.length ? errors : '无')
console.log('console.error:', consoleErrs.length ? consoleErrs : '无')
console.log('截图目录:', SHOT_DIR)
process.exit(pass ? 0 : 1)
