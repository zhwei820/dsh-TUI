/**
 * Extra DeepSeek-compatible key+endpoint pairs: `values.endpoints` of
 * `~/.dsh-tui/settings.json`, one `deepseek-<name>` model route each beside
 * the built-in `deepseek-official` (DEEPSEEK_API_KEY + DEEPSEEK_BASE_URL).
 * Read at boot; a change takes effect on the next start.
 *
 * ```json
 * { "version": 1, "values": { "endpoints": {
 *   "relay": { "baseURL": "https://relay.example.com/anthropic", "apiKeyEnv": "RELAY_API_KEY" }
 * } } }
 * ```
 */
import { isRecord } from './backends/shared/jsonl.js'
import { readTuiSettings, TUI_SETTINGS_FILE } from './tuiSettingsFile.js'

export interface EndpointModel {
  readonly id: string
  readonly name?: string
  readonly contextWindow?: number
  readonly maxTokens?: number
}

export interface EndpointConfig {
  /** The settings key; the route is `deepseek-<name>`. */
  readonly name: string
  readonly provider: string
  readonly displayName: string
  /** A Messages-compatible root, as `DEEPSEEK_BASE_URL` takes it. */
  readonly baseURL: string
  /** Credential reference name (credential store, then the environment); never the key. */
  readonly apiKeyEnv: string
  /** Replaces the default DeepSeek catalog when the endpoint serves other model ids. */
  readonly models?: readonly EndpointModel[]
}

export const ENDPOINT_PROVIDER_PREFIX = 'deepseek-'

/** Route names upstream already owns. */
const RESERVED_NAMES = new Set(['official', 'account'])
const NAME = /^[a-z0-9][a-z0-9-]{0,31}$/u
const REF = /^[A-Za-z_][A-Za-z0-9_]*$/u

export function isEndpointName(name: string): boolean {
  return NAME.test(name) && !RESERVED_NAMES.has(name)
}

export function isCredentialRef(ref: unknown): ref is string {
  return typeof ref === 'string' && REF.test(ref)
}

/** An http(s) URL without credentials, query or fragment. */
export function isEndpointBaseURL(value: unknown): value is string {
  let parsed: URL
  try { parsed = new URL(value as string) } catch { return false }
  return typeof value === 'string' && ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password && !parsed.search && !parsed.hash
}

/** `relay-2` → `RELAY_2_API_KEY`. */
export function defaultApiKeyEnv(name: string): string {
  return `${name.toUpperCase().replaceAll('-', '_')}_API_KEY`
}

function positiveInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined
}

function parseModels(name: string, raw: unknown, problems: string[]): readonly EndpointModel[] | undefined {
  if (raw === undefined) return undefined
  if (!Array.isArray(raw) || raw.length === 0) {
    problems.push(`endpoints.${name}.models must be a non-empty array`)
    return undefined
  }
  const models: EndpointModel[] = []
  for (const entry of raw) {
    const model = typeof entry === 'string' ? { id: entry } : entry
    if (!isRecord(model) || typeof model.id !== 'string' || model.id === '') {
      problems.push(`endpoints.${name}.models: every entry needs a non-empty id`)
      return undefined
    }
    const contextWindow = positiveInteger(model.contextWindow)
    const maxTokens = positiveInteger(model.maxTokens)
    models.push({
      id: model.id,
      ...(typeof model.name === 'string' && model.name !== '' ? { name: model.name } : {}),
      ...(contextWindow === undefined ? {} : { contextWindow }),
      ...(maxTokens === undefined ? {} : { maxTokens }),
    })
  }
  return models
}

/** Validate the raw `endpoints` record; invalid entries are skipped and named in `problems`. */
export function parseEndpoints(raw: unknown): { endpoints: readonly EndpointConfig[]; problems: readonly string[] } {
  const problems: string[] = []
  if (raw === undefined) return { endpoints: [], problems }
  if (!isRecord(raw)) return { endpoints: [], problems: ['endpoints must be an object keyed by endpoint name'] }
  const endpoints: EndpointConfig[] = []
  for (const [name, value] of Object.entries(raw)) {
    if (!isEndpointName(name)) {
      problems.push(`endpoints.${name}: the name must be lowercase letters, digits and "-" (at most 32), and not "official" or "account"`)
      continue
    }
    if (!isRecord(value)) {
      problems.push(`endpoints.${name} must be an object`)
      continue
    }
    const { baseURL, apiKeyEnv, displayName } = value
    if (!isEndpointBaseURL(baseURL)) {
      problems.push(`endpoints.${name}.baseURL must be an http(s) URL without credentials, query or fragment`)
      continue
    }
    if (!isCredentialRef(apiKeyEnv)) {
      problems.push(`endpoints.${name}.apiKeyEnv must name a credential reference such as RELAY_API_KEY (not the key itself)`)
      continue
    }
    const modelProblems = problems.length
    const models = parseModels(name, value.models, problems)
    if (problems.length > modelProblems) continue
    endpoints.push({
      name,
      provider: `${ENDPOINT_PROVIDER_PREFIX}${name}`,
      displayName: typeof displayName === 'string' && displayName !== '' ? displayName : name,
      baseURL,
      apiKeyEnv,
      ...(models === undefined ? {} : { models }),
    })
  }
  return { endpoints, problems }
}

/** The configured endpoints from the settings document. Never throws. */
export function readEndpoints(file: string = TUI_SETTINGS_FILE): { endpoints: readonly EndpointConfig[]; problems: readonly string[] } {
  return parseEndpoints(readTuiSettings(file)?.values.endpoints)
}

/** The configured endpoint serving `provider`, if it is one of these routes. */
export function endpointForProvider(provider: string, endpoints: readonly EndpointConfig[] = readEndpoints().endpoints): EndpointConfig | undefined {
  return endpoints.find(endpoint => endpoint.provider === provider)
}
