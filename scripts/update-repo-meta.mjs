#!/usr/bin/env node
/**
 * 更新 GitHub 仓库的门面信息（description / homepage / topics）。
 * 这些字段直接影响 GitHub 搜索和 topics 页的曝光，改一次一劳永逸。
 *
 * 用法：node scripts/update-repo-meta.mjs [--dry-run]
 * 凭据：GITHUB_TOKEN 环境变量，或 git credential helper 里的 password。
 */
import { execFileSync } from 'node:child_process'

const REPO = 'yzx00123/llm-api-monitor'
const DRY = process.argv.includes('--dry-run')

const payload = {
  description:
    '大模型 API 实时监测器 —— 一屏看完 21 家厂商/多把密钥的可用性、真实延迟、余额与 429 限流状态；从余额反推每日消费并出账单；密钥一键写入 19 个 AI 编码 Agent 配置。(Electron + React + TypeScript)',
  homepage: 'https://github.com/yzx00123/llm-api-monitor/releases/latest',
  topics: [
    'llm',
    'ai',
    'api-monitor',
    'apikey',
    'electron',
    'typescript',
    'react',
    'devtools',
    'openai',
    'anthropic',
    'claude-code',
    'gemini',
    'deepseek',
    'moonshot',
    'dashboard',
    'windows',
    'balance',
    'latency'
  ]
}

function readToken() {
  if (process.env.GITHUB_TOKEN?.trim()) return process.env.GITHUB_TOKEN.trim()
  for (const git of [process.env.GIT_EXECUTABLE, 'git', 'C:\\Users\\jz\\tools\\mingit\\cmd\\git.exe']) {
    if (!git) continue
    try {
      const out = execFileSync(git, ['credential', 'fill'], {
        input: 'protocol=https\nhost=github.com\n\n',
        encoding: 'utf8'
      })
      const password = out.match(/^password=(.+)$/m)?.[1]?.trim()
      if (password) return password
    } catch {
      /* 换下一个 */
    }
  }
  throw new Error('拿不到 GitHub token：设置 GITHUB_TOKEN 或在 git credential helper 里存好凭据')
}

const token = readToken()

async function api(method, url, body) {
  const res = await fetch(`https://api.github.com${url}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'llm-api-monitor-meta'
    },
    body: body ? JSON.stringify(body) : undefined
  })
  const text = await res.text()
  let json
  try {
    json = JSON.parse(text)
  } catch {
    json = { raw: text.slice(0, 200) }
  }
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status}: ${JSON.stringify(json)}`)
  return json
}

if (DRY) {
  console.log('[dry-run] 将写入:', JSON.stringify(payload, null, 2))
  process.exit(0)
}

const before = await api('GET', `/repos/${REPO}`)
console.log('改前 description:', before.description)
console.log('改前 homepage   :', before.homepage || '(空)')
console.log('改前 topics     :', (before.topics || []).join(', ') || '(空)')

const after = await api('PATCH', `/repos/${REPO}`, {
  description: payload.description,
  homepage: payload.homepage
})
// topics 不能走 PATCH /repos，必须走 PUT /repos/:owner/:repo/topics
const topicRes = await api('PUT', `/repos/${REPO}/topics`, { names: payload.topics })
console.log('\n改后 description:', after.description)
console.log('改后 homepage   :', after.homepage)
console.log('改后 topics     :', (topicRes.names || []).join(', '))
console.log('\n✓ 完成')
