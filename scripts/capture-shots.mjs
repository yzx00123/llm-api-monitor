#!/usr/bin/env node
/**
 * 抓 README / 社交平台宣传用的界面截图。
 *
 * 用法：
 *   1) 先带调试端口启动：electron out/main/index.js --remote-debugging-port=9333
 *   2) node scripts/capture-shots.mjs
 *   3) python scripts/shrink-shots.py   # 缩到 1600px 宽
 *
 * 输出到 docs/screenshots/（1440 逻辑宽 × deviceScaleFactor 2 = 2880px 宽）。
 * 截图前会把 DOM 文本里的 C:\Users\<用户名> 替换成 C:\Users\user，避免把本机
 * 用户名带进公开截图（只改文本节点，不触发 React 重渲染）。
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { Cdp } from './cdp.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const OUT = path.join(ROOT, 'docs', 'screenshots')
mkdirSync(OUT, { recursive: true })

const c = await Cdp.connect(Number(process.env.CDP_PORT ?? 9333))
await c.send('Emulation.setDeviceMetricsOverride', {
  width: 1440,
  height: 900,
  deviceScaleFactor: 2,
  mobile: false
})

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 把截图里出现的本机用户名路径统一成 C:\Users\user */
const scrub = async () => {
  const n = await c.eval(`(() => {
    const re = /C:\\\\Users\\\\[^\\\\\\s]+/g
    let n = 0
    const walk = (node) => {
      if (node.nodeType === 3) {
        const v = node.nodeValue
        if (v && re.test(v)) { node.nodeValue = v.replace(re, 'C:\\\\Users\\\\user'); n++ }
        re.lastIndex = 0
        return
      }
      for (const child of node.childNodes || []) walk(child)
    }
    walk(document.body)
    return n
  })()`)
  if (n) console.log('  scrub 替换节点数:', n)
}

const shot = async (name, { full = false } = {}) => {
  await scrub()
  let clip
  if (full) {
    const m = await c.send('Page.getLayoutMetrics')
    const h = Math.ceil(m.cssContentSize?.height ?? m.contentSize.height)
    clip = { x: 0, y: 0, width: 1440, height: Math.min(h, 2200), scale: 1 }
  }
  const { data } = await c.send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: !!clip,
    ...(clip ? { clip } : {})
  })
  const buf = Buffer.from(data, 'base64')
  writeFileSync(path.join(OUT, name), buf)
  console.log('✓', name, (buf.length / 1024).toFixed(0) + ' KB')
}

const nav = async (label) => {
  await c.eval(`(() => {
    const b = [...document.querySelectorAll('.nav-btn')].find((el) => el.innerText.replace(/\\s+/g, ' ').includes(${JSON.stringify(label)}))
    if (b) b.click()
    return !!b
  })()`)
  await sleep(1000)
}

/** 截图要好看一点：监测停着的话先点开始，并等到至少有一轮状态 */
const ensureMonitoring = async () => {
  const stopped = await c.eval(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => x.innerText.trim().endsWith('开始'))
    if (b) { b.click(); return true }
    return false
  })()`)
  if (stopped) {
    console.log('  监测原为停止状态，已点开始，等一轮探测…')
    await sleep(6000)
  }
}

await nav('仪表盘')
await ensureMonitoring()
await shot('01-dashboard.png')

await nav('密钥管理')
await shot('02-keys.png')

await nav('账单')
await sleep(1600)
await shot('03-bills.png', { full: true })

await nav('设置')
await sleep(600)
await shot('04-settings.png')

await c.clickExact('⚡ 测延迟').catch(() => c.clickText('button', '测延迟'))
await sleep(1000)
await shot('05-latency.png')

await nav('仪表盘')
await sleep(500)
await c.eval(`(() => {
  const b = document.querySelector('.box-action[title*="导出"]')
  if (b) b.click()
  return !!b
})()`)
await sleep(1400)
await shot('06-agent-export.png')
await c.eval(`(() => {
  const b = [...document.querySelectorAll('button')].find((x) => x.innerText.trim() === '取消')
  if (b) b.click()
  return true
})()`)

await nav('仪表盘')
c.close()
console.log('done ->', OUT)
