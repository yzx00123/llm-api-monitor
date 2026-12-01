// 数据正确性审计: llm-monitor-config.json + history.gz
// 用法: node scripts/audit-config-data.mjs [configPath]
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

const cfgPath = process.argv[2] || path.join(process.env.APPDATA, 'Electron', 'llm-monitor-config.json')
const issues = []
const info = []
const warn = (m) => issues.push('[warn] ' + m)
const bad = (m) => issues.push('[BAD] ' + m)
const ok = (m) => info.push('[ok] ' + m)

const raw = fs.readFileSync(cfgPath, 'utf8')
const cfg = JSON.parse(raw)
info.push(`config: ${cfgPath} (${raw.length} bytes, mtime ${fs.statSync(cfgPath).mtime.toISOString()})`)

// 1. apiKeys / keyLabels 一致性
const keys = cfg.apiKeys || {}
const labels = cfg.keyLabels || {}
const allKeys = []
for (const [p, arr] of Object.entries(keys)) {
  if (!Array.isArray(arr)) { bad(`apiKeys.${p} 不是数组: ${typeof arr}`); continue }
  arr.forEach((k, i) => {
    if (typeof k !== 'string' || !k.trim()) { bad(`apiKeys.${p}[${i}] 非法: ${JSON.stringify(k)}`); return }
    allKeys.push({ p, i, k })
  })
}
info.push(`apiKeys: ${allKeys.length} 把 (${Object.entries(keys).map(([p, a]) => `${p}=${a.length}`).join(', ')})`)
// label 键 = 完整 key；检查孤儿 label 与缺 label
const keySet = new Set(allKeys.map((x) => x.k))
for (const lk of Object.keys(labels)) {
  if (!keySet.has(lk)) warn(`孤儿 keyLabel: ${lk.slice(0, 14)}… = ${labels[lk]} (对应 key 已不存在)`)
}
let noLabel = 0
for (const { k, p, i } of allKeys) if (!labels[k]) { noLabel++; info.push(`缺 label: ${p}[${i}] ${k.slice(0, 14)}…`) }
if (noLabel === 0) ok('每把 key 都有 label')
// label 冲突（同名不同 key）
const byLabel = {}
for (const { k } of allKeys) { const l = labels[k]; if (l) (byLabel[l] ||= []).push(k) }
for (const [l, ks] of Object.entries(byLabel)) if (ks.length > 1) warn(`label 重名 "${l}" 对应 ${ks.length} 把不同 key`)
// key 尾号冲突（mimo findMimoSessionBySuffix 按尾号匹配）
const bySuffix = {}
for (const { k, p } of allKeys) { const s = k.slice(-6); (bySuffix[s] ||= []).push(`${p}:${labels[k] || '?'}`) }
for (const [s, owners] of Object.entries(bySuffix)) if (owners.length > 1) bad(`key 尾号冲突 ${s} → ${owners.join(' | ')}`)

// 2. providers 自定义供应商
const provs = cfg.providers || {}
info.push(`providers: ${Object.keys(provs).length} 个`)
for (const [pid, pr] of Object.entries(provs)) {
  if (!pr || typeof pr !== 'object') { bad(`provider ${pid} 非法`); continue }
  if (!pr.name) warn(`provider ${pid} 缺 name`)
  if (pr.baseUrl !== undefined && typeof pr.baseUrl !== 'string') warn(`provider ${pid} baseUrl 非字符串`)
}

// 3. mimoSessions / mimo 账单
const sess = cfg.mimoSessions || []
info.push(`mimoSessions: ${sess.length} 条`)
for (const s of sess) {
  if (!s.accountId) bad('会话缺 accountId')
  if (!s.cookie) warn(`会话 ${s.accountId} 缺 cookie`)
  if (s.keySuffixes && new Set(s.keySuffixes).size !== s.keySuffixes.length) warn(`会话 ${s.accountId} keySuffixes 有重复`)
  if (s.updatedAt && Date.now() - s.updatedAt > 30 * 86400e3) warn(`会话 ${s.accountId} updatedAt 超过30天 (${new Date(s.updatedAt).toISOString()})`)
}
if (cfg.mimoCookie) info.push(`legacy mimoCookie 非空 (${cfg.mimoCookie.length} chars) — 迁移后应为空`)
const billRows = cfg.mimoBills || cfg.mimoBillRows || []
info.push(`mimo 账单行: ${billRows.length}`)
if (billRows.length) {
  const dupKeys = {}
  let noAcct = 0
  for (const r of billRows) {
    const k = `${r.d}|${r.m}|${r.k}|${r.a ?? ''}`
    dupKeys[k] = (dupKeys[k] || 0) + 1
    if (r.a == null) noAcct++
  }
  const dups = Object.entries(dupKeys).filter(([, c]) => c > 1)
  if (dups.length) bad(`账单行重复键 ${dups.length} 组, 例: ${dups[0][0]} ×${dups[0][1]}`)
  else ok('账单行无重复键')
  if (noAcct) info.push(`${noAcct} 行缺账号字段 a（老数据）`)
  // 金额/字段类型
  for (const r of billRows) {
    if (typeof r.m !== 'number' || !isFinite(r.m)) { bad(`账单行金额非法: ${JSON.stringify(r).slice(0, 120)}`); break }
  }
}

// 4. balance / history
const bal = cfg.balance || []
info.push(`balance: ${bal.length} 条`)
const balByKey = {}
for (const b of bal) {
  if (!b || typeof b !== 'object') { bad('balance 条目非对象'); continue }
  if (b.amount != null && typeof b.amount !== 'number') warn(`balance ${b.provider} amount 非数字: ${b.amount}`)
  if (b.amount != null && b.amount < 0) warn(`balance ${b.provider} 负数: ${b.amount}`)
  ;(balByKey[b.provider + '#' + (b.keyIndex ?? '')] ||= []).push(b)
}
const histPath = cfgPath.replace(/\.json$/, '.history.json.gz')
if (fs.existsSync(histPath)) {
  const gz = fs.readFileSync(histPath)
  const hist = JSON.parse(zlib.gunzipSync(gz).toString('utf8'))
  info.push(`history: ${histPath} (${gz.length}B gz → ${JSON.stringify(hist).length}B, entries=${Array.isArray(hist) ? hist.length : Object.keys(hist).length})`)
  const h = Array.isArray(hist) ? hist : hist.history || []
  let future = 0, old = 0
  for (const e of h) {
    if (e && e.t) {
      if (e.t > Date.now() + 3600e3) future++
      if (e.t < Date.now() - 400 * 86400e3) old++
    }
  }
  if (future) warn(`history 有 ${future} 条时间在未来`)
  if (old) info.push(`history 有 ${old} 条超过400天`)
} else info.push('history 文件不存在')

// 5. 顶层字段类型
for (const f of ['apiKeys', 'keyLabels', 'providers', 'settings', 'balance']) {
  if (cfg[f] === undefined) info.push(`顶层缺字段 ${f} (将用默认值)`)
}

console.log('==== INFO ====')
info.forEach((l) => console.log(' ' + l))
console.log('==== ISSUES ====')
if (!issues.length) console.log(' (无)')
issues.forEach((l) => console.log(' ' + l))
process.exit(issues.some((i) => i.startsWith('[BAD]')) ? 2 : 0)
