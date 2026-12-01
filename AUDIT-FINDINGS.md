# llm-api-monitor 全面审计发现清单（2026-12-01，v1.5.5 基线）

来源：5 个只读子代理（main-core / monitor / mimo-report / aux-preload / renderer）+ 自建数据脚本 + CDP 黑盒测试。
用途：修复阶段逐项勾销。修完一项在行尾标 `[x]`。

> **状态：全部处理完毕（v1.5.6）。** 74 项里 72 项已修，2 项明确不修（C3 夏令时时区、D3 历史文档快照，
> 原因见行内标注）。回归：`tsc -p tsconfig.node.json` 0 错、`npm run build` 通过、
> 密钥文件导入 40 用例通过、`check:agent` 19/19 目标 + 协议矩阵 + JSONC 边界用例全过。

## A. 高优先级（数据正确性）

- [x] A1 [high] index.ts:576 `monitor:setKeys` 删除 key 不做 balanceHistory 的 keyIndex 重排（store.ts:625-662 removeApiKey 才有，但 preload removeApiKey 是死代码，渲染层删 key 走 setKeys）→ 删 k0 后 k1 新样本混进 `pid#0` 旧样本，report baseline 把别人剩余的钱算成当天消费。修法：抽 reindexBalanceHistory 按 key 字符串映射，setKeys handler 内调用。
- [x] A2 [high] index.ts:901-927 MiMo 账单老行缺 `a`（≤1.5.4）与新行合并键永不相等（`…|` vs `…|123456`）→ 同一账单重复入账、totalCost 翻倍、旧份归「未知账号（老数据）」。修法：单会话时回填 `a`，或合并时尝试空账号键。
- [x] A3 [high] mimo.ts:416-427 短路分支（余额 200）不校验 `keyFound = existing.keySuffixes.includes(keySuffix)`，boundBy 永不清除 → 连错号后重试被永久翻成成功。修法：短路时复核归属，keyFound=false 不落 boundBy。
- [x] A4 [high] mimo.ts:134-147 `clearSessionCookies` 只清 xiaomimimo 4 个 cookie，account.xiaomi.com SSO cookie 不清 → 第二次点连接被自动登回上个账号（与注释 :382-383 不符）。修法：同清 SSO 域 cookie 或换 partition。
- [x] A5 [high] mimoBill.ts:24,142-166 `signCache` 模块级单槽不按账号区分 + index.ts:909 共用 `persist:mimo-bill` 分区 → 多账号导入时账号 2..N 用账号 1 的签名 → 假「登录已过期」或 0 行，持续 ~10h（缓存未过期）。修法：按 accountId/cookie 分桶缓存。
- [x] A6 [high] report.ts:342-372 buildUsageReport 把多账号 MiMo 采样当单一序列差分（UsageSample 无 accountId，monitor.ts:353-361 全局 90s 节流）→ 用量/金额失真（负差钳 0 + 切回凭空多出）。修法：UsageSample 增 accountId，分序列差分。

## B. 中优先级

- [x] B1 [medium] mimo.ts:395-407 loginInFlight 复用时忽略新 opts → B 卡复用 A 卡登录结果。
- [x] B2 [medium] mimo.ts:362-366,480-483 keyList 失败回退 `existing?.keySuffixes ?? []` → 超时误报「登错号」；MimoConnectResult.keySuffixes 声称可 null 实际永数组。
- [x] B3 [medium] mimoBill.ts:261-270 只判 Array.isArray 不校验 `json.code !== 0`/分页 → 整月静默 0 行仍 ok:true。
- [x] B4 [medium] mimoBill.ts:119-140 refreshPh 固定 1200ms 取 ph，primeCookies 不清旧 cookie → 慢加载误报「登录已过期」。
- [x] B5 [medium] mimoBill.ts:242-259 单月 fetch 抛错走外层 catch 返回 ok:false 空表，已拉月份全丢（与注释矛盾）。修法：按月 try/catch。
- [x] B6 [medium] index.ts:932 importBills 失败返回 `{ok:false,needLogin,error}` 不满足 d.ts MimoBillSummary 形状；MimoBillPanel.tsx:65-66 在判 ok 前 setSummary → 失败清空已导入表。
- [x] B7 [medium] ProviderManager.tsx:173-180 编辑供应商时 API Key 输入框被静默忽略（编辑分支不走 addApiKey）。
- [x] B8 [medium] ProviderCard.tsx:180-196 handleMimoConnect 只处理 `res?.ok && keyFound===false`，`ok:false` 被吞 + 12s notice timer 不清理。
- [x] B9 [medium] KeyManager.tsx:77-93 handleBulkImport 无 try/catch，detectKey reject 则按钮永久卡「识别中...」。
- [x] B10 [medium] Report.tsx:301-317 load 无 catch，读取失败伪装成「这 30 天没有检测到消费」。
- [x] B11 [medium] agentExport.ts:850 新建 `~/.dsh/.credentials.yaml` 用裸模板拼 apiKey（不走 yaml 库）→ key 含 `: `/` #`/引号等时写出非法凭据，且 verify 只 yaml.parse 会静默丢值。修法：parseDocument + setIn。
- [x] B12 [medium] agentExport.ts:695-697,709 upsertJsoncProviderEntry 两处产出非法 JSONC（根 `{}` 尾逗号；provider 末项行尾注释吞逗号）→ applyAgentExport 先写盘后校验，文件已损坏却报「已放弃写入」。修法：写前 parse 自检。
- [x] B13 [medium] agentExport.ts:156,166 kimiCode、minimaxCode spec 缺 `protocol:'anthropic'` → 给 Kimi CLI/Minimax Code 写 openai 风格 baseUrl，按代码自身文档不可用。修法：加 protocol + check 脚本同步。
- [x] B14 [medium] bailianQuota.ts:332-352 getFreeQuota 无 fetch 超时/AbortSignal → 网关挂起时 inFlight 永不 settle，额度面板卡死到重启。修法：Promise.race 超时 + 清理 inFlight。
- [x] B15 [medium] bailianQuota.ts:252-256,262-289 summarize overview 分支只取第一类（Text）的 totalModelCount/over50/over80，而 token 系列遍历全部 5 类 → 统计口径混杂。
- [x] B16 [medium] scripts/push-via-api.mjs:135 `git rev-parse HEAD:${file}` 对被删文件报 fatal → 含删除的提交永远推不上去（应 exit 2 明示不支持）。

## C. 低优先级

- [x] C1 [low] mimo.ts:419-428 短路时 status 0（超时/断网）落入完整登录流程强制重登。
- [x] C2 [low] report.ts:559 + index.ts:489 buildReportCsv 已带 ﻿ 又拼一次 → 双 BOM。
- [x] C3 [low] report.ts:247 等 DST 时区窗口日期回拨（中国用户不受影响）。 —— **不修**（只影响有夏令时的时区，用户在国内；改了要重写整个窗口分桶逻辑，风险大于收益）
- [x] C4 [low] report.ts:403-404 monthCost 取 latest 控制台原值，跨月未运行时口径与 monthToken 打架。
- [x] C5 [low] report.ts:539-543 CSV 合计行各列舍入口径不一致，差几分钱。
- [x] C6 [low] mimoBill.ts:270 monthStats.rows 记 list.length 而非 normalizeRow 过滤后条数，月报虚高。
- [x] C7 [low] providers.ts:236-243 detectProvider 全仓无调用方死代码。
- [x] C8 [low] MimoBillPanel refresh 不清 error/无序号守卫。
- [x] C9 [low] KeyManager 复制 msg timer 绕过 flash。
- [x] C10 [low] ProviderManager flash timer 不清理。
- [x] C11 [low] bailianQuota load(force) 在飞时被吞。
- [x] C12 [low] LatencyTest 失败显示「0 ms」。
- [x] C13 [low] Report 统计卡加载中显示 0.00。
- [x] C14 [low] exportMsg 永久残留。
- [x] C15 [low] BailianQuota logout 无 catch。
- [x] C16 [low] Settings patchExtra 无 catch。
- [x] C17 [low] Settings「更新日志」按钮开仓库首页而非 releases。
- [x] C18 [low] Settings.tsx:258 硬编码 `%APPDATA%\Electron\...` 打包后路径错。
- [x] C19 [low] statusShallowEqual 不比 currency/accountId/total_used。
- [x] C20 [low] copied/notice timer 不清理。
- [x] C21 [low] App.tsx:99-105 初始化无 catch。
- [x] C22 [low] App.tsx:75 死 cast。
- [x] C23 [low] removeApiKey 不清 keyLabels。
- [x] C24 [low] index.ts:932 失败返回形状（并入 B6）；importBills 无 in-flight 守卫。
- [x] C25 [low] mimoConnect ok:false 无消费；loginInFlight 合并不同 keySuffix（并入 B1）。
- [x] C26 [low] setInterval 不落 settings + NaN 校验。
- [x] C27 [low] store.ts:296-312 历史 gz 解析失败兜底读空再覆盖原文件 → 账本永久清空。
- [x] C28 [low] addCustomProvider 不查 id 重复。
- [x] C29 [low] deleteCustomProvider 不清 balanceHistory/keyLabels。
- [x] C30 [low] addBrokeAlerted 死 API。
- [x] C31 [low] findMimoSessionBySuffix 尾号相同命中错账号。
- [x] C32 [low] migrateMimoSessions 老会话 keySuffixes 空成僵尸。
- [x] C33 [low] agentExport.ts:1084-1096 verifyAgentConfig 对 json/jsonc 不查 llm-monitor 条目真写入。
- [x] C34 [low] agentExport.ts:1066-1081 backupConfigOnce 只备份一次，后续覆盖不刷新 .bak。
- [x] C35 [low] AgentExportModal.tsx:111-137 vs :171-185 write 不校验 plan 对应当前 options（350ms 防抖窗口内写入与预览不一致）。
- [x] C36 [low] preload/index.ts:60-79 on* 订阅清理用 removeAllListeners 整频道，第二个订阅者被误摘。
- [x] C37 [low] release-github.mjs:68-69 版本参数正则不匹配 `v1.3.7`（v 开头）→ 静默回退发错版本。
- [x] C38 [low] release-github.mjs:95 changelog 正则无词边界，`### v1.5.50` 前缀误匹配。
- [x] C39 [low] release-github.mjs:171-179 上传先 DELETE 后 POST，失败留半途状态。
- [x] C40 [low] release-github.mjs:137 listReleases 只取第一页 100 条。
- [x] C41 [low] release-github.mjs:75-88 resolveCommit 回退 HEAD，tag 位置可能错。
- [x] C42 [low] push-via-api.mjs:21 import.meta.dirname 需 Node≥20.11（与 release-github 不一致）。
- [x] C43 [low] push-via-api.mjs:94 JSON.parse 未包 try。
- [x] C44 [low] check-agent-export.mjs:311 rmSync 不在 finally，断言失败留脏文件。
- [x] C45 [low] check-agent-export.mjs:205 主矩阵对非 gemini 目标一律喂 openai 密钥，修复 B13 后需按 protocol 选 profile。
- [x] C46 [low] agentExport.ts:719-729 envSnippet 裸拼双引号 shell 串不转义。
- [x] C47 [low] agentExport.ts:315 expand() 缺失 %VAR% 静默空串。
- [x] C48 [low] agentExport.ts:524-526 normalizeJson5 不删注释/不支持单引号 → 带注释 openclaw.json 永远无法导出。
- [x] C49 [low] bailianQuota.ts:199 expireAt 硬假设毫秒时间戳。
- [x] C50 [low] bailianQuota.ts:366-392 注释说保留窗口实际成功即 close；每 1.5s force 轮询偏暴力。

## D. 文档/杂项

- [x] D1 README 结构树（line 79-95）未列 MimoBillPanel/Report/LatencyTest/Settings 与 lib/parseKeyFile.ts。
- [x] D2 `npm run ship` = build+dist+release，dist 内已含 build，重复构建。
- [x] D3 docs/compose/spec/llm-api-monitor.md 是 2026-10-28 过时快照（不改，已注明）。 —— **不修**（历史设计快照，保留原样）

## E. 已确认无问题（不需处理）

- IPC 契约 39 handler = 39 invoke，事件 3=3，形状抽查一致（aux-preload + ipc-contract 双确认）。
- 数据审计: dev 配置 apiKeys/keyLabels 10/10 一致、history 账本内部一致（无倒序/NaN/负值/未来时间）、`mimo#-1` 182 条是设计（账号级钱包固定 keyIndex=-1）、负余额是 provider 真实数据。
- monitor.ts mimo「没钱」保留逻辑（429 余额不足不清成连接控制台）是有意设计。
-签名参数组装、月份游标跨年、report 时区基准、CSV 转义、dailySpend 分桶、内置 baseUrl 无前缀冲突。
- removeApiKey 的 keyIndex 重排逻辑本身正确（但渲染层走不到，见 A1）。
- 环境: 测试 key 误删事故已恢复（setKeys(bak) identical-to-backup:true，labels 10/10）。

## F. 待办（修复阶段之外）

- [x] audit-monitor 子代理结果已归（见 G 节），5/5 完成。
- Stage2 主题断言修复重跑（主题按钮: 跟随系统/月之亮面/月之暗面）。
- Stage3+ 功能测试: 延迟测试/账单报表/agent导出/百炼/MiMo 登录流程。
- 修后回归 + npm run build + commit + push + release v1.5.6 + 重启用户应用。

## G. audit-monitor 结果（monitor.ts 全文 2033 行逐行）

- [x] G1 [medium] monitor.ts:635-639（配合 :609-647、:1465、:394-401）— 瞬态探测失败覆盖 `errorCode:'余额不足，无法调用'`：欠费 key 一次网络抖动（failures<3）→ errorCode 置 undefined → **误发 refilled（假恢复）**；failures≥3 → errorCode 换成网络错误 → 掉出 pollBrokeKeys 名单（唯一欠费 key 时 stopBrokePoll，10s 免费余额轮询停），恢复后再发 'broke' 重复欠费通知。L535 'checking' 分支特意保留了 errorCode，失败路径没对称处理。修法：`!result.success` 保留 prev.errorCode；refilled 判定要求上一轮确为成功。
- [x] G2 [medium] monitor.ts:353-365 + :81-89 + report.ts:322-407 + store.ts:404-414 — 多账号 MiMo 用量样本串账（= A6 同根因）：节流键单 'mimo'、UsageSample 无 accountId、buildUsageReport 按时间差分 → 跳变负数/虚高。修法同 A6。
- [x] G3 [low] monitor.ts:1408 — DeepSeek `total_used: toAmount(b?.topped_up_balance)` 字段语义错（充值余额≠已用；正确 = granted+topped_up−total）。当前无 UI 消费方，只污染 BalanceInfo 契约。
- [x] G4 [low] monitor.ts:1615（同型 :357）— `lastBalanceAt.set` 在 fetch **之前**，失败也占 60s 配额（余额最长滞后 60s+interval）；sampleMimoUsage 同理占 90s 窗口。修法：成功后再 set（失败用短负缓存）。
- [x] G5 [low] monitor.ts:540 + :1337-1340 + :1639-1663 — mimoAccountCache 按 statusKey 节流而非按账号，TTL 过期轮同账号 4 把 key 同时 miss → 4 个并发 fetchMimoBalance（注释承诺"同一账号只打一次"）。修法：按 accountId 存 in-flight Promise。
- [x] G6 [low] monitor.ts:1325-1326 — 孤儿兜底不校验 key 归属：`orphans.length===1` 就把任何 suffix 查不到的 key 接到该会话 → 窗口期串号（孤儿=「连接成功但 /apiKeys 拉取失败」的另一账号时）。修法：回填成功前不兜底，或校验 suffix 属于该账号。
- [x] G7 [low] monitor.ts:1079、:1848 — anthropic 协议 URL 拼接缺 `/v1` 守卫：testAnthropic 裸拼 `${baseUrl}/v1/messages`（连尾斜杠都不 strip），latencyTest 只 strip 斜杠；自定义中转站 baseUrl 带 `/v1` → `/v1/v1/messages` 全挂。修法：复用 listModels:1725-1727 的归一化。
- [x] G8 [low] monitor.ts:1793 vs :1740 — listModels 超时文案写 '请求超时（20s）' 实际 12_000ms。
- [x] G9 [low] index.ts:946-957（根因 monitor.ts:1943/:1953）— 测延迟 token 从不入账：latencyTest 仅 isStreamDone 分支带 usage，IPC handler 只 recordLatencyResult 不调 appendProbeUsage → 报表系统性漏记测延迟开销。修法：recordLatencyResult 或 handler 上报 usage。
- [x] G10 [low] monitor.ts:722 — isOutOfMoney 含裸 `credit` 与宽松 `quota.{0,10}exceeded`，429 路径用更严 looksLikeOutOfBalance(:732) → 非 429 响应 "quota exceeded"（部分网关 403 措辞）误判欠费强制 error+余额 0+broke 轮询。修法：非 429 分支复用严格正则。
- [x] G11 [low] monitor.ts:478 vs :274-281 — in-flight 期间指定 keyIndex 检查被静默丢弃（probeNow 才挂 pendingRecheck），用户轮次中点"检查"无探测无提示。修法：也记 pendingRecheck。
- [x] G12 [low] monitor.ts:441-453 vs :500-693 — stopAll 不中止在途轮次（已开跑的 round 打完剩余 key，最长 并发数×10s）。修法：在途轮次挂 abort 标志，worker 每 key 前检查。

### monitor 已查无问题维度

余额单位换算/四舍五入（toAmount 修掉 0 当空老 bug、recordBalanceSample 拒非有限数、各 provider 端点解析正确）；mimoAccountCache 键串号（键=accountId 一一对应，仅并发浪费）；MiMo suffix→独立 cookie、401/403 处理；限流时间/重置/徽标（Retry-After 秒数与 HTTP 日期解析正确、throttledUntil epoch、429 keepStatus 不误报）；轮询/定时器（inFlight 去重、队列防积压）；app 挂起恢复；update 回调（拷贝后 send）；历史 latency 环（cap 30、remap、purge）；余额样本去重/裁剪/gzip（tmp+renameSync 原子写、500ms 合批带 unref）；聚合 sum/avg、CSV 总计（dailySpend 每钱包首日基线+负值截 0）；错误路径不覆盖余额为 0/成功；与 preload/index.d.ts 类型契约全部一致。

读过行号: monitor.ts 全文 L1-2033、store.ts L1-748、mimo.ts L1-507、providers.ts L1-244、report.ts L1-560、preload/index.d.ts L1-419、index.ts L122-299/L930-974/L1028-1043。
