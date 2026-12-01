// 功能测试 Stage 2: 交互流程（设置/间隔/监测开关/密钥CRUD/供应商CRU/账单操作）
// 每个场景独立 try/catch，单场景失败不中断其余。
import { Cdp, Checker } from './cdp.mjs'
import path from 'node:path'

const SHOT_DIR = path.join(process.env.TEMP || '.', 'audit-shots')
const c = await Cdp.connect(9333)
const errors = []
const ck = new Checker('Stage2 交互流程')

await c.send('Runtime.enable')
// 先整页 reload，让渲染层状态与主进程（刚才被脚本直接改过）同步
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

const scenario = async (name, fn) => {
  try {
    await fn()
    console.log(`  [ok] ${name}`)
  } catch (e) {
    ck.ok(false, name, String(e.message || e).slice(0, 300))
    console.log(`  [FAIL] ${name}: ${String(e.message || e).slice(0, 200)}`)
  }
}

const nav = async (text) => {
  await c.clickText('.nav-btn', text)
  await new Promise((r) => setTimeout(r, 600))
}

const shot = (name) => c.screenshot(path.join(SHOT_DIR, `${name}.png`))

try {
  // ===== S2-1 头部间隔切换（持久化验证）=====
  await scenario('间隔切换 5分钟→5秒 并持久化', async () => {
    const before = await c.eval(`window.electronAPI.getSettings()`)
    await c.eval(`
      (() => {
        const s = document.querySelector('select.interval-select')
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
        setter.call(s, '5000')
        s.dispatchEvent(new Event('change', { bubbles: true }))
      })()`)
    await new Promise((r) => setTimeout(r, 800))
    const after = await c.eval(`window.electronAPI.getSettings()`)
    ck.eq(after.intervalMs, 5000, 'settings.intervalMs=5000')
    ck.eq(after.intervalMs !== before.intervalMs, true, '间隔确实变了')
    // 恢复
    await c.eval(`
      (() => {
        const s = document.querySelector('select.interval-select')
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
        setter.call(s, String(${before.intervalMs}))
        s.dispatchEvent(new Event('change', { bubbles: true }))
      })()`)
    await new Promise((r) => setTimeout(r, 600))
    const back = await c.eval(`window.electronAPI.getSettings()`)
    ck.eq(back.intervalMs, before.intervalMs, '间隔已恢复原值')
  })

  // ===== S2-2 停止/开始监测 =====
  await scenario('停止→开始监测状态同步', async () => {
    const hasStop = await c.exists('.btn-stop')
    if (hasStop) {
      await c.click('.btn-stop')
      await c.waitFor(`!!document.querySelector('.btn-start')`, 5000)
      const st = await c.eval(`window.electronAPI.getSettings()`)
      ck.eq(st.enabled, false, '停止后 settings.enabled=false')
    }
    await c.click('.btn-start')
    await c.waitFor(`!!document.querySelector('.btn-stop')`, 5000)
    const st2 = await c.eval(`window.electronAPI.getSettings()`)
    ck.eq(st2.enabled, true, '开始后 settings.enabled=true')
  })

  // ===== S2-3 密钥管理: 批量导入 + 删除 =====
  await scenario('密钥管理 批量导入2把→删除还原', async () => {
    await nav('密钥管理')
    await c.waitFor(`document.querySelector('textarea') !== null`, 5000)
    const before = await c.eval(`Object.values(window.electronAPI ? {} : {}).length || 0`) // noop
    const keysBefore = await c.eval(`window.electronAPI.getKeys()`)
    const countBefore = Object.values(keysBefore).flat().length

    // 批量粘贴: 厂商|密钥 两行
    await c.eval(`
      (() => {
        const ta = document.querySelector('textarea')
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
        setter.call(ta, 'deepseek|sk-audit-tmp-aaaa1111\\nmoonshot|sk-audit-tmp-bbbb2222')
        ta.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)
    await c.clickText('button', '导入密钥')
    await new Promise((r) => setTimeout(r, 1000))
    const keysAfter = await c.eval(`window.electronAPI.getKeys()`)
    const countAfter = Object.values(keysAfter).flat().length
    ck.eq(countAfter, countBefore + 2, `导入后 +2 (${countBefore}→${countAfter})`)
    ck.ok((keysAfter.deepseek || []).some(k => k.includes('audit-tmp-aaaa1111')), 'deepseek 测试 key 已入库')
    ck.ok((keysAfter.moonshot || []).some(k => k.includes('audit-tmp-bbbb2222')), 'moonshot 测试 key 已入库')
    await shot('06-keys-after-import')

    // 删除这两把：必须从 .key-chip 这一层找（.key-item 是「按厂商分组」的整组容器，
    // 在它里面 querySelector('.key-chip-remove') 会点掉组内第一把真 key —— 踩过一次，
    // 双误删原始密钥后从备份恢复的）。
    for (let i = 0; i < 4; i++) {
      const more = await c.eval(`
        (() => {
          for (const chip of document.querySelectorAll('.key-chip')) {
            const t = chip.innerText || ''
            if (!t.includes('1111') && !t.includes('2222')) continue
            const btn = chip.querySelector('.key-chip-remove')
            if (btn) { btn.click(); return true }
          }
          return false
        })()`)
      if (!more) break
      await new Promise((r) => setTimeout(r, 500))
    }
    await new Promise((r) => setTimeout(r, 800))
    const keysFinal = await c.eval(`window.electronAPI.getKeys()`)
    const countFinal = Object.values(keysFinal).flat().length
    ck.eq(countFinal, countBefore, `删除后还原 (${countFinal} vs ${countBefore})`)
    ck.ok(!JSON.stringify(keysFinal).includes('audit-tmp'), '测试 key 已清干净')
  })

  // ===== S2-4 供应商: 添加（整页表单）→出现→删除 =====
  await scenario('供应商 添加自定义→出现→删除', async () => {
    await nav('供应商')
    await c.waitFor(`document.body.innerText.includes('添加供应商')`, 5000)
    const provsBefore = await c.eval(`window.electronAPI.getProviders()`)
    await c.clickText('button', '添加供应商')
    await c.waitFor(`document.querySelector('.provider-form-page') !== null`, 5000)
    ck.ok(true, '点添加供应商进入表单页')

    // 按 placeholder 填: id / 名称 / API端点
    await c.eval(`
      (() => {
        const set = (el, v) => {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
          setter.call(el, v)
          el.dispatchEvent(new Event('input', { bubbles: true }))
          el.dispatchEvent(new Event('change', { bubbles: true }))
        }
        const byPh = (ph) => [...document.querySelectorAll('.provider-form-page input')].find(i => (i.placeholder||'').includes(ph))
        set(byPh('my-provider'), 'audit-test-tp')
        set(byPh('Claude 官方'), '审计测试中转站')
        set(byPh('api.example.com/v1'), 'https://audit-test.example.com/v1')
      })()`)
    // 保存: 表单 footer 的「添加」
    await c.clickText('.provider-form-footer button', '添加')
    await new Promise((r) => setTimeout(r, 1500))
    const provsAfter = await c.eval(`window.electronAPI.getProviders()`)
    const created = (provsAfter || []).find(p => p.id === 'audit-test-tp' || (p.name || '').includes('审计测试'))
    ck.ok(!!created, '自定义供应商已创建', `新增=${JSON.stringify((provsAfter || []).filter(p => !p.builtin).slice(-2))}`)
    await shot('07-provider-created')

    if (created) {
      // 列表里找它的删除入口（供应商卡片上的 删除/×）
      const delOk = await c.eval(`
        (() => {
          const cards = [...document.querySelectorAll('[class*=card], [class*=provider-item], [class*=prov]')]
          const target = cards.find(el => (el.innerText||'').includes('审计测试中转站') && el.querySelector('button'))
          if (!target) return 'no-card'
          const btns = [...target.querySelectorAll('button')]
          const del = btns.find(b => /删除|×|✕/.test((b.innerText||'') + ' ' + b.className))
          if (!del) return 'no-btn:' + btns.map(b => (b.innerText||'') + '.' + b.className).join(',')
          del.click()
          return 'clicked'
        })()`)
      await new Promise((r) => setTimeout(r, 800))
      // 确认弹窗（若有）
      await c.eval(`
        (() => {
          const m = document.querySelector('.modal, [class*=confirm], [class*=dialog]')
          if (!m) return
          const btn = [...m.querySelectorAll('button')].find(b => /删除|确定|确认/.test(b.innerText||''))
          if (btn) btn.click()
        })()`)
      await new Promise((r) => setTimeout(r, 1200))
      const provsFinal = await c.eval(`window.electronAPI.getProviders()`)
      const still = (provsFinal || []).find(p => p.id === 'audit-test-tp' || (p.name || '').includes('审计测试'))
      ck.ok(!still, '自定义供应商已删除', `del=${delOk}`)
    }
  })

  // ===== S2-5 账单页: 导入按钮无会话提示 + 视图切换 =====
  await scenario('账单页 无会话点导入应提示登录', async () => {
    await nav('账单')
    await c.waitFor(`document.body.innerText.includes('导入最近') || document.body.innerText.includes('账单')`, 6000)
    await c.clickText('button', '导入最近')
    await new Promise((r) => setTimeout(r, 2500))
    const t = await c.bodyText()
    ck.ok(t.includes('连接控制台') || t.includes('登录') || t.includes('控制台'), '无会话时提示需要登录控制台', t.slice(0, 400))
    await shot('08-bill-no-session')
    // 时间范围/图表切换不崩
    await c.clickText('button', '近 7 天')
    await new Promise((r) => setTimeout(r, 500))
    await c.clickText('button', '柱状图')
    await new Promise((r) => setTimeout(r, 500))
    const chartOk = await c.eval(`document.body.innerText.length > 500`)
    ck.ok(chartOk, '时间范围/图表类型切换正常')
    await shot('09-bill-chart')
  })

  // ===== S2-6 设置: 外观子页主题切换 =====
  await scenario('设置-外观 主题切换并恢复', async () => {
    await nav('设置')
    await new Promise((r) => setTimeout(r, 500))
    await c.clickExact('◐ 外观')
    await new Promise((r) => setTimeout(r, 600))
    const t = await c.bodyText()
    ck.ok(t.includes('主题') || t.includes('深色') || t.includes('浅色') || t.includes('跟随'), '外观页含主题选项', t.slice(0, 200))
    const themeBefore = (await c.eval(`window.electronAPI.getSettings()`)).theme
    // 主题按钮的文案是「跟随系统 / 月之亮面 / 月之暗面」（带图标，innerText 里可能有换行）
    const themeBtns = await c.eval(`
      (() => [...document.querySelectorAll('button')]
        .map(b => ({
          raw: (b.innerText||'').trim(),
          text: (b.innerText||'').replace(/\\s+/g, ' ').trim()
        }))
        .filter(x => /(跟随系统|月之亮面|月之暗面|深色|浅色)/.test(x.text))
        .map(x => x.text))()`)
    console.log('    theme options:', JSON.stringify(themeBtns))
    const labelOfTheme = (v) => (v === 'light' ? '月之亮面' : v === 'dark' ? '月之暗面' : '跟随系统')
    if (themeBtns.length >= 2) {
      const current = labelOfTheme(themeBefore)
      const target = themeBtns.find(x => !x.includes(current)) || themeBtns[0]
      await c.clickExact(target)
      await new Promise((r) => setTimeout(r, 800))
      const themeAfter = (await c.eval(`window.electronAPI.getSettings()`)).theme
      ck.ok(themeAfter !== themeBefore, `主题切换生效 (${themeBefore}→${themeAfter})`)
      await shot('10-theme-switched')
      // 恢复
      const restore = themeBtns.find(x => x.includes(current))
      if (restore) {
        await c.clickExact(restore)
        await new Promise((r) => setTimeout(r, 600))
        const back = (await c.eval(`window.electronAPI.getSettings()`)).theme
        ck.eq(back, themeBefore, '主题已恢复')
      }
    } else {
      ck.ok(false, '找到主题选项按钮', JSON.stringify(themeBtns))
    }
  })

  // ===== S2-7 设置: 监控子页 =====
  await scenario('设置-监控 子页渲染', async () => {
    await nav('设置')
    await new Promise((r) => setTimeout(r, 400))
    await c.clickExact('◉ 监控')
    await new Promise((r) => setTimeout(r, 600))
    const t = await c.bodyText()
    ck.ok(t.length > 300, '监控子页渲染', t.slice(0, 150))
    await shot('11-settings-monitor')
  })

  // ===== S2-8 设置: 关于子页版本 =====
  await scenario('设置-关于 版本信息', async () => {
    await nav('设置')
    await new Promise((r) => setTimeout(r, 400))
    await c.clickExact('ⓘ 关于')
    await new Promise((r) => setTimeout(r, 600))
    const t = await c.bodyText()
    ck.ok(/v?\d+\.\d+\.\d+/.test(t), '关于页有版本号', t.slice(-200))
    await shot('12-settings-about')
  })

  ck.eq(errors, [], 'Stage2 无未捕获页面异常')
} finally {
  c.close()
}

const pass = ck.report()
console.log('\n页面异常:', errors.length ? errors : '无')
process.exit(pass ? 0 : 1)
