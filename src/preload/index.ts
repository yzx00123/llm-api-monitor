import { contextBridge, ipcRenderer } from 'electron'
import type { IpcRendererEvent } from 'electron'
import type { AgentExportOptions } from '../main/agentExport'

/**
 * 订阅主进程推送，返回只摘掉自己那个 listener 的取消函数。
 *
 * 以前三个 on* 都用 `removeAllListeners(channel)`：只要页面里还有第二个订阅者
 * （或同一个 App 里两处订阅同一频道），其中任意一处 cleanup 就会把别处的监听一起
 * 干掉，之后再也不刷新（C36）。
 */
function onPush<T>(
  channel: string,
  map: (args: unknown[]) => T,
  callback: (value: T) => void
): () => void {
  const listener = (_event: IpcRendererEvent, ...args: unknown[]): void => {
    callback(map(args))
  }
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

contextBridge.exposeInMainWorld('electronAPI', {
  getProviders: () => ipcRenderer.invoke('monitor:getProviders'),
  getKeys: () => ipcRenderer.invoke('monitor:getKeys'),
  getKeyLabels: () => ipcRenderer.invoke('monitor:getKeyLabels'),
  setKeyLabel: (key: string, label: string) => ipcRenderer.invoke('monitor:setKeyLabel', key, label),
  setKeys: (keys: Record<string, string[]>) => ipcRenderer.invoke('monitor:setKeys', keys),
  addApiKey: (providerId: string, keys: string[]) => ipcRenderer.invoke('monitor:addApiKey', providerId, keys),
  removeApiKey: (providerId: string, keyIndex: number) => ipcRenderer.invoke('monitor:removeApiKey', providerId, keyIndex),
  getCustomProviders: () => ipcRenderer.invoke('monitor:getCustomProviders'),
  addCustomProvider: (provider: any) => ipcRenderer.invoke('monitor:addCustomProvider', provider),
  updateCustomProvider: (id: string, updates: any) => ipcRenderer.invoke('monitor:updateCustomProvider', id, updates),
  deleteCustomProvider: (id: string) => ipcRenderer.invoke('monitor:deleteCustomProvider', id),
  getSettings: () => ipcRenderer.invoke('monitor:getSettings'),
  updateSettings: (updates: any) => ipcRenderer.invoke('monitor:updateSettings', updates),
  getStatuses: () => ipcRenderer.invoke('monitor:getStatuses'),
  setInterval: (intervalMs: number) => ipcRenderer.invoke('monitor:setInterval', intervalMs),
  startMonitoring: (providerIds: string[], intervalMs: number) =>
    ipcRenderer.invoke('monitor:start', providerIds, intervalMs),
  stopMonitoring: () => ipcRenderer.invoke('monitor:stop'),
  checkNow: (providerId: string, keyIndex?: number) => ipcRenderer.invoke('monitor:checkNow', providerId, keyIndex),
  importCustom: (entries: Array<{ baseUrl: string; key: string; providerId?: string }>) =>
    ipcRenderer.invoke('monitor:importCustom', entries),
  detectKey: (key: string) => ipcRenderer.invoke('monitor:detectKey', key),
  mimoConnect: (keySuffix?: string) => ipcRenderer.invoke('monitor:mimoConnect', keySuffix),
  bailianGetQuota: (force?: boolean) => ipcRenderer.invoke('bailian:getQuota', force),
  bailianLogin: () => ipcRenderer.invoke('bailian:login'),
  bailianLogout: () => ipcRenderer.invoke('bailian:logout'),
  mimoGetBills: () => ipcRenderer.invoke('mimo:getBills'),
  mimoImportBills: (months?: number) => ipcRenderer.invoke('mimo:importBills', months),
  latencyTest: (opts: {
    providerId: string
    key: string
    model?: string
    text?: string
    maxTokens?: number
    timeoutMs?: number
  }) => ipcRenderer.invoke('monitor:latencyTest', opts),
  listModels: (providerId: string, key: string) =>
    ipcRenderer.invoke('monitor:listModels', providerId, key),
  getVersion: () => ipcRenderer.invoke('app:getVersion'),
  getConfigPath: () => ipcRenderer.invoke('app:getConfigPath'),
  copyText: (text: string) => ipcRenderer.invoke('app:copyText', text),
  saveTextFile: (opts: { defaultName: string; content: string }) =>
    ipcRenderer.invoke('app:saveTextFile', opts),
  exportStatusCsv: () => ipcRenderer.invoke('app:exportStatusCsv'),
  // 消费账单（本地账本推导，不联网）
  getDailyReport: (days?: number, currency?: string) =>
    ipcRenderer.invoke('report:getDaily', days, currency),
  getUsageReport: (days?: number) => ipcRenderer.invoke('report:getUsage', days),
  // 通用 token 用量（本软件探测自身消耗，全厂商）
  getTokenReport: (days?: number) => ipcRenderer.invoke('report:getToken', days),
  exportReportCsv: (days?: number, currency?: string) =>
    ipcRenderer.invoke('report:exportCsv', days, currency),
  detectAgentConfigs: () => ipcRenderer.invoke('app:detectAgentConfigs'),
  previewAgentConfig: (opts: AgentExportOptions) =>
    ipcRenderer.invoke('app:previewAgentConfig', opts),
  writeAgentConfig: (opts: AgentExportOptions) => ipcRenderer.invoke('app:writeAgentConfig', opts),
  onStatusUpdate: (callback: (statuses: Record<string, unknown>) => void) =>
    onPush('monitor:statusUpdate', (args) => args[0] as Record<string, unknown>, callback),
  // 监测开关的真实状态（托盘里点开始/停止、主进程自动恢复都会推过来）
  onMonitoringState: (callback: (state: { monitoring: boolean }) => void) =>
    onPush('monitor:state', (args) => args[0] as { monitoring: boolean }, callback),
  // 文件导入时主进程可能自动新建自定义供应商，通知界面重新拉供应商列表
  onProvidersChanged: (callback: (createdIds: string[]) => void) =>
    onPush('providers:changed', (args) => (args[0] ?? []) as string[], callback),
})
