// IPC 契约三方交叉检查: ipcMain.handle vs preload 暴露 vs renderer 调用 vs index.d.ts
import fs from 'node:fs'
import path from 'node:path'

const root = process.argv[2] || '.'
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8')

const indexTs = read('src/main/index.ts')
const preloadTs = read('src/preload/index.ts')
const dts = read('src/preload/index.d.ts')

// 1. handler 注册（主进程）
const handlers = new Set([...indexTs.matchAll(/ipcMain\.handle\(\s*'([^']+)'/g)].map((m) => m[1]))
// 2. preload invoke 的 channel
const invokes = new Set([...preloadTs.matchAll(/invoke\(\s*'([^']+)'/g)].map((m) => m[1]))
// 3. preload 暴露的方法名（exposeInMainWorld 对象字面量的顶层 key，缩进2格）
const bridgeLit = preloadTs.match(/exposeInMainWorld\(\s*'[^']+'\s*,\s*\{([\s\S]*?)\n\}\)/)
const bridgeKeys = new Set()
if (bridgeLit) for (const m of bridgeLit[1].matchAll(/\n  ([A-Za-z0-9_]+)\s*[:(]/g)) bridgeKeys.add(m[1])
// 4. index.d.ts 中 electronAPI 接口的方法
const iface = dts.match(/interface\s+(?:Window\['electronAPI'\]|ElectronAPI)[\s\S]*?\n\}/) ||
  dts.match(/declare\s+global[\s\S]*?\{([\s\S]*?)\n\}\s*\}/)
const dtsKeys = new Set()
const ifaceBlock = dts.match(/interface\s+ElectronAPI\s*\{([\s\S]*?)\n\}/)
if (ifaceBlock) for (const m of ifaceBlock[1].matchAll(/\n\s+(?:readonly\s+)?([A-Za-z0-9_]+)\s*[:(<]/g)) dtsKeys.add(m[1])
// 5. renderer 调用: window.electronAPI.xxx( / electronAPI.xxx( / 解构
const rendererFiles = []
const walk = (d) => {
  for (const f of fs.readdirSync(path.join(root, d), { withFileTypes: true })) {
    const p = path.join(d, f.name)
    if (f.isDirectory()) walk(p)
    else if (/\.(ts|tsx)$/.test(f.name)) rendererFiles.push(p)
  }
}
walk('src/renderer/src')
const rendererCalls = new Map()
for (const f of rendererFiles) {
  const src = read(f)
  for (const m of src.matchAll(/(?:window\.)?electronAPI\.([A-Za-z0-9_]+)\s*\(/g)) {
    if (!rendererCalls.has(m[1])) rendererCalls.set(m[1], [])
    rendererCalls.get(m[1]).push(`${f}:${src.slice(0, m.index).split('\n').length}`)
  }
  // 解构用法: const { a, b } = window.electronAPI
  for (const m of src.matchAll(/(?:const|let|var)\s*\{([^}]+)\}\s*=\s*(?:window\.)?electronAPI/g)) {
    for (const name of m[1].split(',').map((s) => s.trim().split(':')[0].trim()).filter(Boolean)) {
      if (!rendererCalls.has(name)) rendererCalls.set(name, [])
      rendererCalls.get(name).push(`${f}:${src.slice(0, m.index).split('\n').length} (解构)`)
    }
  }
}
// 6. 监听器 onXxx
const listeners = new Set([...preloadTs.matchAll(/\n\s+(on[A-Za-z0-9_]+)\s*[:(]/g)].map((m) => m[1]))

console.log(`handlers=${handlers.size} invokes=${invokes.size} bridgeKeys=${bridgeKeys.size} dtsKeys=${dtsKeys.size} rendererCalls=${rendererCalls.size}`)

const problems = []
for (const h of handlers) if (!invokes.has(h)) problems.push(`[死 handler] ${h}: main 注册但 preload 未调用`)
for (const i of invokes) if (!handlers.has(i)) problems.push(`[缺 handler] ${i}: preload 调用但 main 未注册 → 运行时抛错`)
for (const k of bridgeKeys) if (!dtsKeys.has(k) && !listeners.has(k)) problems.push(`[dts 缺声明] electronAPI.${k}: preload 暴露但 index.d.ts 无声明`)
for (const k of dtsKeys) if (!bridgeKeys.has(k)) problems.push(`[dts 幽灵声明] ${k}: index.d.ts 声明但 preload 未暴露`)
for (const [m, locs] of rendererCalls) {
  if (!bridgeKeys.has(m)) problems.push(`[renderer 调未暴露] electronAPI.${m} — ${locs.join(', ')}`)
}
for (const k of bridgeKeys) {
  if (!rendererCalls.has(k) && !k.startsWith('on')) problems.push(`[未使用暴露] ${k}: 暴露了但 renderer 没调用（可能是死代码或遗漏）`)
}
console.log('\n==== PROBLEMS ====')
console.log(problems.length ? problems.map((p) => ' [!] ' + p).join('\n') : ' (无)')
process.exit(problems.some((p) => p.startsWith(' [缺') || p.startsWith(' [死') || p.startsWith(' [renderer')) ? 1 : 0)
