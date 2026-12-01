# 引流物料包（Launch Kit）

> 目标：把 https://github.com/yzx00123/llm-api-monitor 推给「手上有多个大模型 API Key 的开发者 / AI 编码工具用户」。
> 这个项目没有预算、没有团队，能用的杠杆只有三个：**真实痛点 + 可验证的截图 + 开发者社区的信任**。
> 所以物料全部围绕「我自己的痛苦是什么 / 做出来长什么样 / 你可以现在下载试」来写，不写虚的形容词。

---

## 0. 一句话定位（所有平台都围绕它变体）

> **十几家厂商、几十把 API Key，一屏看完谁掉线、谁慢、谁没钱。**

三个支撑点（发帖时按平台挑 2~3 个讲，别全铺）：

1. **真实延迟 + 429 自动退避**：每把 key 每轮只发 `hi` + `max_tokens=1`，测的是真实往返；被限流按 `Retry-After` 退避，不误报掉线，卡片上标「限流 23:40」。
2. **账单能对账**：从余额采样反推每天每家花了多少（跨厂商通用），配折线/柱状/树状图和 CSV；MiMo、阿里云百炼这种「只给累计值」的还能把控制台历史账单/免费额度抓回本地。
3. **密钥一键进 Agent 配置**：19 个 AI 编码工具（Claude Code / Codex / Gemini CLI / Cursor / OpenClaw / DeepSeek Harness …），写入前预览全文、写入后回读校验、只改自己那一条。

**不要做的事**：不要说「最强/神器/颠覆」，不要在技术社区刷重复内容，不要伪造 star 数。V2EX/HN 用户对这种东西极其敏感，一次就够拉黑。

---

## 1. V2EX（首选，试水用它）

- 节点：`分享创造`（`/go/create`）
- 标题（选一个）：

```
[分享创造] 做了个多厂商 API Key 监测器：一屏看完余额、延迟、限流状态
```

```
[分享创造] 十几家厂商的 key 管不过来，我写了个桌面端体检仪（Electron + React）
```

- 正文（直接粘贴，改成你自己的口吻）：

```markdown
手上同时用着 DeepSeek、Kimi、通义、智谱、小米 MiMo、还有两个中转站，每次想知道「哪把 key 还能用、谁今天特别慢、这个月谁把我的钱花完了」，都要挨个登录后台翻一遍。翻了两个月实在受不了，写了个桌面工具。

主要做三件事：

1. **一屏状态**：每把 key 一个卡片，实时延迟、在线/掉线、余额、认证失效都在上面。轮询间隔 5 秒到 24 小时随便设。
2. **429 自动退避**：探测请求只有 `hi` + `max_tokens=1`，被厂商限流时按 `Retry-After` 退避，卡片标「限流 23:40」，到点自动恢复 —— 不会一直顶着 429 把自己搞进黑名单。
3. **账单**：余额接口只要给 `available`，就能从采样差值反推每天每家的消费（跨厂商通用，不依赖各家账单接口），折线/柱状/树状图 + CSV 导出。

额外两个自己最常用的：
- 小米 MiMo 的余额接口只给累计值，历史消费补不回来 → 登录一次控制台，一键把最近 18 个月的消费明细（按天 × 模型 × 密钥）抓回本地账本，重复导入自动去重。
- 阿里云百炼免费额度是按模型发的（每模型 100 万 token / 90 天），官方没查询接口 → 同样登录一次，账单页按模型列出剩余量、进度条、到期日。

技术栈：Electron 33 + React 18 + TypeScript，本地 electron-store 存密钥，账单 gzip 单独落盘（两天数据 160KB → 9KB），前台约 156MB。

Windows 安装包在这里（免安装版没做，NSIS 安装器）：https://github.com/yzx00123/llm-api-monitor/releases/latest

源码 MIT。踩过的坑写在 README 更新日志里（比如「删 key 后余额样本 keyIndex 没重排导致报表算错」这种）。

想听两句反馈：这种工具你会用吗？最想要的下一步功能是什么（比如多平台打包 / 手机上看 / 团队共享）？
```

- 注意：V2EX 对 `分享创造` 有「不要纯广告」的潜规则 —— 一定要有「技术细节 / 踩坑 / 求反馈」，链接放最后，别开头就甩 GitHub。

---

## 2. 掘金（长文，占搜索流量）

- 标题：

```
我用 Electron 写了个 API Key 体检仪：余额反推消费、429 自动退避、把密钥一键塞进 19 个 AI 编码工具
```

- 结构（长文，配 4 张图）：
  1. **痛点**：多厂商 key 管理的三个麻烦（状态、钱、配置）。
  2. **整体设计**：主进程轮询引擎 + 渲染层卡片；为什么用 Electron（要读本地 Agent 配置文件 + 托盘驻留）。
  3. **技术点 1：429 与退避**。讲 `Retry-After` / 指数退避、状态机（在线/限流/欠费/认证失效）、为什么不能把瞬态失败当成掉线（会被厂商再罚一次）。
  4. **技术点 2：从余额反推消费**。采样策略（90 秒节流）、按 `provider#keyIndex` 分序列差分、跨天/跨月边界、删 key 后 keyIndex 重排（这里可以讲一个真实的 bug：删掉第 0 把 key 后，第 1 把的采样落进旧序列，报表把别人的钱算成当天消费）。
  5. **技术点 3：把控制台数据搬进本地**。小米 MiMo 的 HmacSHA256 签名 + `ph` 轮询；百炼免费额度的 5 类 Text 接口聚合。
  6. **技术点 4：Electron 内存**。禁用 GPU 加速 + V8 堆上限 + 隐藏时 GC，前台 156MB / 后台 148MB。
  7. **踩坑与回归**：写了一套 CDP 驱动的界面回归（83 项）+ 40 项导入单测 + 19 个 Agent × 协议矩阵，为什么值得。
  8. 结尾：GitHub 链接 + 安装包。

- 掘金读者吃「真实数据对比 + 代码片段」，每个技术点贴 10~20 行关键代码。

---

## 3. 知乎

- 方式 A（回答现成问题）：搜「如何管理多个大模型 API Key」「大模型 API 余额怎么查」，写 800 字回答，最后带 GitHub 链接。
- 方式 B（想法/文章）：标题同上，知乎想法区发 3 行 + 一张图更适合冷启动。
- 开头模板：

```
先说我自己的情况：DeepSeek、Kimi、通义、智谱、MiMo 各一把，还有两个中转站的 key，一共十来把。
痛点不是「没有工具」，而是每个厂商后台长不一样、余额口径不一样、有的还不给账单。
所以我自己写了……
```

- 注意：知乎对外链有折叠，正文里放 `github.com/yzx00123/llm-api-monitor`（不加 https），评论区再补完整链接。

---

## 4. 小红书（面向「程序员/自律/AI 学习」人群）

- 封面标题（大字）：`十几个 AI 的 Key，一屏管完` / `我的 AI 花钱监控台，长这样`
- 9 图顺序：①仪表盘成品图 ②账单图表 ③密钥管理 ④延迟测试 ⑤导出到 Agent ⑥痛点文字图 ⑦「429 自动退避」说明 ⑧下载方式 ⑨GitHub 二维码
- 正文（口语、短句、带 emoji，别放长段落）：

```
用 AI 写代码的人都懂的痛👇
开了十来个平台的 key，想知道哪个还能用、谁这个月花了多少钱，
每天要开 5 个后台翻……

所以我给自己写了个桌面小工具（Windows）：
✅ 所有 key 一屏看：在线、延迟、余额
✅ 被限流自动歇一会儿，不硬刚
✅ 账单按天算，谁花的钱一目了然
✅ 一键把 key 塞进 Claude Code / Cursor 的配置

免费开源，GitHub 搜 llm-api-monitor
#AI编程 #程序员 #效率工具 #大模型 #开源
```

- 小红书对链接不友好 → 引流到「评论区/主页简介」，或让用户搜 GitHub 关键词。

---

## 5. 即刻（maker 圈，转化率高）

```
把所有大模型 API Key 收进一个桌面窗口的第 40 天：
现在打开它就知道哪家今天慢、哪把 key 又没钱了、这个月谁吃掉了我的预算。

顺手加了两个我觉得最实用的：
· 小米 MiMo / 百炼控制台的历史账单和免费额度，登录一次就能抓回本地
· 密钥一键写进 Claude Code / Cursor / DeepSeek Harness 等 19 个 Agent 配置

开源在 GitHub（llm-api-monitor），Windows 安装包直接下。
```

配 2 张图（仪表盘 + 账单），并发到「创造者」相关圈子。

---

## 6. 少数派（投稿，慢但长尾好）

- 栏目：`效率工具` / `App+`
- 标题：`派评 | LLM API Monitor：把十几家厂商的 API Key 收进一块仪表盘`
- 要求：至少 6 张高清图、体验流程完整（安装 → 导入 → 看状态 → 查账单 → 导出 Agent）、客观评价（写出缺点：只支持 Windows、无手机端、MiMo/百炼需要登录控制台）。
- 稿件走 `sspai.com` 投稿入口，或先发到社区「Matrix」区试水。

---

## 7. X / Twitter（英文，面向海外 LLM 开发者）

```
I got tired of logging into 8 different LLM dashboards to check which API key still works,
which endpoint is slow today, and who ate my budget this month.

So I built a desktop monitor for it: one screen, every provider, real latency + balance + 429 backoff.

It also:
• reconstructs daily spend per provider from balance deltas
• pulls historical MiMo / Bailian console bills into a local ledger
• one-click writes a key into 19 AI coding agents' configs (Claude Code, Codex, Cursor…)

Electron + React, ~156MB RAM, Windows installer, MIT.
github.com/yzx00123/llm-api-monitor
```

配 1 张仪表盘 + 1 张账单图（1600px 宽）。发完在 `#LLM #devtools #buildinpublic` 下跟进一条 thread 讲 429 退避的坑。

---

## 8. Show HN（英文，只讲工程）

- 标题：`Show HN: Desktop monitor for multi-provider LLM API keys (latency, balance, 429 backoff)`
- 正文：

```
I run keys across ~10 providers (OpenAI-compatible, Anthropic, Gemini) plus a couple of proxies.
Checking "is this key still alive / how slow is it today / how much did I burn" meant opening
a different dashboard per provider, several times a day.

llm-api-monitor is an Electron app that polls each key with a minimal request (max_tokens=1),
records real round-trip latency, backs off per-key on 429 (Retry-After / exponential), and derives
per-day spend from balance snapshots for providers that expose a balance endpoint.

Two things that took the most work:
- spend reconstruction: balance samples are diffed per (provider, keyIndex) series, with a
  reindex pass when keys are deleted, otherwise samples from a different key leak into the series.
- pulling data out of consoles that have no API: MiMo bills need an HMAC-signed request plus a
  token scraped from the console page; Bailian free quota needs 5 typed endpoints aggregated.

Windows-only installer for now, MIT. Feedback on the polling/backoff design welcome.
```

- HN 规则：不要求 star，不在评论里反复贴链接，认真回每一条技术质疑。

---

## 9. Reddit

- `r/LocalLLaMA`（读一下 self-promo 规则，通常允许但有比例限制）：
  标题 `I built a desktop dashboard to track latency/balance/429s across ~21 LLM providers`
- `r/SideProject`：更宽松，适合展示。
- `r/selfhosted`：不太匹配（不是 Web 服务），跳过。

---

## 10. 60 秒短视频脚本（B站 / 抖音 / 视频号）

| 时间 | 画面 | 台词/字幕 |
|---|---|---|
| 0-5s | 五个浏览器标签在各自后台翻来翻去 | 「为了看我的 AI 还能不能用，我每天要开五个网页」 |
| 5-10s | 切到仪表盘全屏 | 「后来我把它们收进了一个窗口」 |
| 10-20s | 鼠标划过卡片，延迟数字闪动 | 「每把 key 的真实延迟、余额、是否被限流」 |
| 20-30s | 账单页折线图 | 「每天谁花了多少钱，从余额变化算出来的，不用等厂商账单」 |
| 30-40s | 点导出到 Agent，弹出配置预览 | 「选一把 key，一键写进 Claude Code、Cursor 的配置」 |
| 40-50s | 设置页资源占用 | 「常驻后台 150 兆，探测请求只有两个 token」 |
| 50-60s | GitHub 页面 + 安装包 | 「免费开源，GitHub 搜 llm-api-monitor」 |

---

## 11. 发布节奏（建议）

| 时间 | 动作 |
|---|---|
| D0 | GitHub 补齐 topics/description/License/截图（本仓库已做），确认 Release 有安装包 |
| D0 晚 | V2EX 分享创造（北京时间 20:00-22:00 流量最好） |
| D1 | 掘金长文 + 知乎回答 |
| D2 | 即刻 + 小红书（同一套图） |
| D3 | X thread + Show HN（美西时间上午 = 北京 23:00 左右） |
| D4 | 向 awesome-list 提 PR（见下） |
| 之后 | 每收一条 issue 就发一条「已修复」短帖，比一次性推更有长尾 |

---

## 12. GitHub 侧优化清单（决定「点进来之后会不会用」）

- [x] 仓库 topics：`ai` `llm` `api-monitor` `electron` `typescript` `react` `devtools` `openai` `anthropic` `claude-code` `dashboard` `windows`
- [x] description 补上关键词（现在：`大模型 API 实时监测器 - 多厂商可用性/延迟/余额监控 (Electron)`）
- [x] homepage 指向 Releases（下载转化）
- [x] README 顶部放下载徽章 + 首屏截图 + 「为什么做这个」
- [x] `docs/screenshots/` 放 6 张实拍图（路径里的用户名已替换成 `user`）
- [ ] LICENSE 文件（README 已写 MIT，需在根目录补 `LICENSE` 才会显示协议徽章）
- [ ] 给仓库打 tag（`git tag v1.5.6 && git push --tags`，Release 页面才显示源码 tag）
- [ ] 开 `Issues` 模板（bug / feature）—— 有人提 issue 是社区活起来的信号
- [ ] 提 PR 到这些 awesome 列表（每个列表的收录标准不同，先读 CONTRIBUTING）：
  - `awesome-chatgpt` / `awesome-llm-apps` / `awesome-ai-tools`
  - `awesome-electron`（工具类）
  - 中文的 `awesome-llm`（如果有活跃维护的）

---

## 13. 我（AI）不能替你做的事

- **不能替你注册账号、登录你的 V2EX / 小红书 / 知乎 / X 账号发帖**，也不建议用脚本自动跨平台群发（平台反作弊会连号封）。
- 如果你愿意，可以：把某个平台的 API token 给我（例如 X API、Reddit API），我写脚本按上面的文案直接发；
  但更稳的做法是你复制上面的文案自己发，我在旁边根据评论实时改话术。
- 数据我这边可以随时更新：star 数、下载数、issue 数变化后，文案里的「X 位用户」之类的数字我可以重算。
