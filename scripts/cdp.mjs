// CDP 驱动器: 连接 Electron 的 remote debugging port，提供 eval/click/wait/screenshot 等
// 用法: import { Cdp } from './cdp.mjs'  (Node >= 22 自带全局 WebSocket)
import fs from 'node:fs'
import path from 'node:path'

export class Cdp {
  constructor(port = 9333) {
    this.port = port
    this.ws = null
    this.id = 0
    this.pending = new Map()
    this.events = []
  }

  static async connect(port = 9333, timeoutMs = 15000) {
    const deadline = Date.now() + timeoutMs
    let targets = null
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/list`)
        targets = await res.json()
        if (targets.length) break
      } catch {
        /* not up yet */
      }
      await new Promise((r) => setTimeout(r, 300))
    }
    if (!targets || !targets.length) throw new Error(`CDP :${port} 无可用 target`)
    // 选页面型 target（排除 devtools/background）
    const page = targets.find((t) => t.type === 'page' && !/devtools/.test(t.url)) || targets[0]
    const c = new Cdp(port)
    c.targetId = page.id
    c.ws = new WebSocket(page.webSocketDebuggerUrl)
    await new Promise((res, rej) => {
      const to = setTimeout(() => rej(new Error('ws 连接超时')), 8000)
      c.ws.onopen = () => {
        clearTimeout(to)
        res()
      }
      c.ws.onerror = (e) => {
        clearTimeout(to)
        rej(new Error('ws 错误: ' + e.message))
      }
    })
    c.ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data)
      if (msg.id && c.pending.has(msg.id)) {
        const { res, rej } = c.pending.get(msg.id)
        c.pending.delete(msg.id)
        if (msg.error) rej(new Error(`CDP ${msg.error.message}`))
        else res(msg.result)
      } else if (msg.method) {
        // 原生 confirm/alert 会同步阻塞渲染进程：不处理的话后续 Runtime.evaluate
        // 全部超时（踩过一次：供应商删除的 confirm 弹窗把整轮测试卡死）。
        if (msg.method === 'Page.javascriptDialogOpening') {
          c.lastDialog = msg.params?.message ?? ''
          c.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {})
        }
        c.events.push(msg)
      }
    }
    await c.send('Page.enable').catch(() => {})
    return c
  }

  send(method, params = {}) {
    const id = ++this.id
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej })
      this.ws.send(JSON.stringify({ id, method, params }))
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id)
          rej(new Error(`CDP ${method} 超时`))
        }
      }, 30000)
    })
  }

  /**
   * 在页面上下文执行；awaitPromise=true，所以表达式本身返回 Promise 也会被 await。
   * 兼容两种写法:
   *   1) 表达式 / IIFE: `(() => {...})()`、`(async () => {...})()`、`window.electronAPI.getKeys()`
   *   2) 函数体: `const a = await foo(); return a`（首字符不是 ( [ ! { 引号 数字 new 等时按函数体包 async IIFE）
   */
  async eval(expression) {
    const src = String(expression).trim()
    const looksLikeExpression = /^[([!{"'`\d\-]|^new\b|^typeof\b|^void\b|^function\b/.test(src)
    const needsAsync = /\b(await|Promise)\b/.test(src)
    const finalExpr = needsAsync && !looksLikeExpression ? `(async()=>{${src}})()` : src
    const r = await this.send('Runtime.evaluate', {
      expression: finalExpr,
      awaitPromise: true,
      returnByValue: true
    })
    if (r.exceptionDetails) {
      const d = r.exceptionDetails
      throw new Error('页面异常: ' + (d.exception?.description || d.text))
    }
    return r.result.value
  }

  /** 等待表达式为真，超时抛错。expr 在页面里执行 */
  async waitFor(expr, timeoutMs = 8000, intervalMs = 150) {
    const deadline = Date.now() + timeoutMs
    let last
    while (Date.now() < deadline) {
      try {
        last = await this.eval(expr)
        if (last) return last
      } catch (e) {
        last = String(e)
      }
      await new Promise((r) => setTimeout(r, intervalMs))
    }
    throw new Error(`waitFor 超时: ${expr} (最后值: ${JSON.stringify(last)})`)
  }

  async click(selector) {
    const ok = await this.eval(`
      (() => {
        const el = document.querySelector(${JSON.stringify(selector)})
        if (!el) return false
        el.scrollIntoView({ block: 'center' })
        el.click()
        return true
      })()`)
    if (!ok) throw new Error(`click 找不到元素: ${selector}`)
  }

  async exists(selector) {
    return await this.eval(`!!document.querySelector(${JSON.stringify(selector)})`)
  }

  async text(selector) {
    return await this.eval(`(document.querySelector(${JSON.stringify(selector)})||{}).innerText ?? null`)
  }

  /** 设置 input[type=text]/textarea 的值并触发 React 受控事件 */
  async setInput(selector, value) {
    const ok = await this.eval(`
      (() => {
        const el = document.querySelector(${JSON.stringify(selector)})
        if (!el) return false
        const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
        const setter = Object.getOwnPropertyDescriptor(proto, 'value').set
        setter.call(el, ${JSON.stringify(value)})
        el.dispatchEvent(new Event('input', { bubbles: true }))
        el.dispatchEvent(new Event('change', { bubbles: true }))
        return true
      })()`)
    if (!ok) throw new Error(`setInput 找不到元素: ${selector}`)
  }

  /** 给 file input 设文件（需路径在本机） */
  async setFiles(selector, files) {
    const { root } = await this.send('DOM.getDocument', { depth: 0 })
    const { nodeId } = await this.send('DOM.querySelector', { nodeId: root, selector })
    if (!nodeId) throw new Error(`setFiles 找不到 input: ${selector}`)
    await this.send('DOM.setFileInputFiles', { files, nodeId })
  }

  /** 点击包含指定文字的按钮/元素（默认最多重试 5 秒，等 React 渲染完成） */
  async clickText(selector, text, waitMs = 5000) {
    const deadline = Date.now() + waitMs
    let ok = false
    do {
      ok = await this.eval(`
        (() => {
          const els = [...document.querySelectorAll(${JSON.stringify(selector)})]
          const el = els.find(e => (e.innerText || '').includes(${JSON.stringify(text)}))
          if (!el) return false
          el.scrollIntoView({ block: 'center' })
          el.click()
          return true
        })()`)
      if (ok) return
      await new Promise((r) => setTimeout(r, 200))
    } while (Date.now() < deadline)
    throw new Error(`clickText 找不到含「${text}」的 ${selector}`)
  }

  /** 深度优先找「可点击的、innerText 归一化后等于 text」的最内层元素并点击（适合侧栏/子标签） */
  async clickExact(text) {
    const ok = await this.eval(`
      (() => {
        const norm = s => (s || '').replace(/\\s+/g, ' ').trim()
        const want = norm(${JSON.stringify(text)})
        const all = [...document.querySelectorAll('button,li,div,span,a,[role=button],[role=tab]')]
        const exact = all.filter(e => norm(e.innerText) === want)
        if (!exact.length) return false
        // 取最深的（无子元素也是 exact 的）
        const el = exact.reduce((a, b) => (a.contains(b) ? b : a))
        el.scrollIntoView({ block: 'center' })
        el.click()
        return true
      })()`)
    if (!ok) throw new Error(`clickExact 找不到恰好等于「${text}」的元素`)
  }

  /** 读取全部可见文字（整页） */
  async bodyText() {
    return await this.eval(`document.body.innerText`)
  }

  async screenshot(filePath) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' })
    fs.writeFileSync(filePath, Buffer.from(data, 'base64'))
    return filePath
  }

  close() {
    try {
      this.ws?.close()
    } catch {
      /* ignore */
    }
  }
}

/** 断言收集器 */
export class Checker {
  constructor(name) {
    this.name = name
    this.passed = []
    this.failed = []
  }
  ok(cond, label, detail = '') {
    if (cond) this.passed.push(label)
    else this.failed.push(`${label}${detail ? ` — ${detail}` : ''}`)
  }
  eq(actual, expected, label) {
    const a = JSON.stringify(actual)
    const e = JSON.stringify(expected)
    this.ok(a === e, label, `期望 ${e} 实际 ${a}`)
  }
  report() {
    const total = this.passed.length + this.failed.length
    console.log(`\n### ${this.name}: ${this.passed.length}/${total} 通过`)
    for (const f of this.failed) console.log('  [FAIL] ' + f)
    return this.failed.length === 0
  }
}
