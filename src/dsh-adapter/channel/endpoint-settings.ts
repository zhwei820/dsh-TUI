/**
 * `/settings` fields over `values.endpoints` of the dsh-tui namespace
 * (../../endpointsConfig.ts), appended to the dsh-tui section. Fields are
 * generated from the user layer, so the list follows adds and removals after
 * each save (the screen re-reads sections then). Routes register at boot:
 * every change applies on the next start.
 */
import { isRecord } from '../../backends/shared/jsonl.js'
import { defaultApiKeyEnv, isCredentialRef, isEndpointBaseURL, isEndpointName } from '../../endpointsConfig.js'
import type { TuiSettingsField, TuiSettingsGroup, TuiSettingsSection } from '../../adapter/ports/channel-settings.js'

const GROUP = 'endpoints'

const ENDPOINTS_GROUP: TuiSettingsGroup = Object.freeze({
  id: GROUP, mode: 'page', title: 'Model endpoints', descriptions: Object.freeze({ zh: '模型端点' }),
})

const RESTART_EN = 'Restart dsh-tui (/restart) to apply.'
const RESTART_ZH = '重启 dsh-tui（/restart）后生效。'

function modelIds(models: unknown): string {
  if (!Array.isArray(models)) return ''
  return models.flatMap(model => typeof model === 'string' ? [model] : isRecord(model) && typeof model.id === 'string' ? [model.id] : []).join(', ')
}

function endpointFields(name: string, entry: Readonly<Record<string, unknown>>): TuiSettingsField[] {
  const label = (en: string, zh: string) => ({ label: `${name}: ${en}`, descriptions: { zh: `${name}：${zh}` } })
  const fields: TuiSettingsField[] = [
    {
      // The whole entry: clearing the URL removes the endpoint.
      path: ['endpoints', name], ...label('base URL', '地址'), kind: 'text', group: GROUP,
      hint: `Messages-compatible root. Clear to remove this endpoint. ${RESTART_EN}`,
      hintDescriptions: { zh: `Messages 兼容根地址。清空即删除该端点。${RESTART_ZH}` },
      format: () => typeof entry.baseURL === 'string' ? entry.baseURL : '',
      parse(text) {
        const baseURL = text.trim()
        if (baseURL === '') return { kind: 'clear' }
        return isEndpointBaseURL(baseURL) ? { kind: 'set', value: { ...entry, baseURL } } : undefined
      },
    },
    {
      path: ['endpoints', name, 'displayName'], ...label('display name', '显示名'), kind: 'text', group: GROUP,
      placeholder: name,
    },
    {
      path: ['endpoints', name, 'apiKeyEnv'], ...label('key reference', 'key 引用名'), kind: 'text', group: GROUP,
      hint: 'Credential store name, then environment variable. Not the key itself.',
      hintDescriptions: { zh: '先查凭据库，再查同名环境变量；不是 key 本身。' },
      parse(text) {
        const ref = text.trim()
        return isCredentialRef(ref) ? { kind: 'set', value: ref } : undefined
      },
    },
  ]
  if (isCredentialRef(entry.apiKeyEnv)) fields.push({
    path: ['endpoints', name, 'apiKey'], ...label('API key', 'API 密钥'), kind: 'text', group: GROUP,
    secret: { ref: entry.apiKeyEnv },
    hint: `Saved to the credential store as ${entry.apiKeyEnv}; never displayed. DEEPSEEK_* / DSH_* names are reserved — export those instead.`,
    hintDescriptions: { zh: `保存到凭据库 ${entry.apiKeyEnv}，不再显示原值。DEEPSEEK_* / DSH_* 为保留名，请改用环境变量。` },
  })
  fields.push({
    path: ['endpoints', name, 'models'], ...label('models', '模型'), kind: 'text', group: GROUP,
    hint: 'Comma-separated model ids; blank uses the DeepSeek catalog.',
    hintDescriptions: { zh: '逗号分隔的模型 id；留空使用 DeepSeek 默认目录。' },
    format: () => modelIds(entry.models),
    parse(text) {
      const ids = [...new Set(text.split(',').map(id => id.trim()).filter(id => id !== ''))]
      if (ids.length === 0) return { kind: 'clear' }
      // Keep the detail (contextWindow, …) of ids that stay.
      const kept = Array.isArray(entry.models) ? entry.models : []
      return { kind: 'set', value: ids.map(id => kept.find(model => isRecord(model) && model.id === id) ?? id) }
    },
  })
  return fields
}

/** The endpoints group and fields for the dsh-tui section, from its user layer. */
export function endpointSettings(user: unknown): { group: TuiSettingsGroup; fields: TuiSettingsField[] } {
  const raw = isRecord(user) ? user.endpoints : undefined
  const endpoints: Readonly<Record<string, unknown>> = isRecord(raw) ? raw : {}
  const add: TuiSettingsField = {
    path: ['endpoints'], label: 'Add endpoint', descriptions: { zh: '添加端点' }, kind: 'text', group: GROUP,
    placeholder: 'name https://host/anthropic [KEY_REF]',
    hint: `"name URL [key reference]"; the reference defaults to NAME_API_KEY. Routes appear as deepseek-<name> in /model. ${RESTART_EN}`,
    hintDescriptions: { zh: `格式「名字 地址 [key 引用名]」，引用名默认 名字_API_KEY；在 /model 中显示为 deepseek-<名字>。${RESTART_ZH}` },
    format: () => '',
    parse(text) {
      const parts = text.trim().split(/\s+/u).filter(part => part !== '')
      // A blank confirm rewrites what is there.
      if (parts.length === 0) return { kind: 'set', value: { ...endpoints } }
      const [name, baseURL, apiKeyEnv, ...rest] = parts
      if (name === undefined || !isEndpointName(name) || name in endpoints || rest.length > 0) return undefined
      if (!isEndpointBaseURL(baseURL)) return undefined
      if (apiKeyEnv !== undefined && !isCredentialRef(apiKeyEnv)) return undefined
      return { kind: 'set', value: { ...endpoints, [name]: { baseURL, apiKeyEnv: apiKeyEnv ?? defaultApiKeyEnv(name) } } }
    },
  }
  return {
    group: ENDPOINTS_GROUP,
    fields: [add, ...Object.entries(endpoints).flatMap(([name, entry]) => endpointFields(name, isRecord(entry) ? entry : {}))],
  }
}

/** `section` with the endpoints group appended, read from `user`. */
export function withEndpointSettings(section: TuiSettingsSection, user: unknown): TuiSettingsSection {
  const { group, fields } = endpointSettings(user)
  return { ...section, groups: [...(section.groups ?? []), group], fields: [...section.fields, ...fields] }
}
