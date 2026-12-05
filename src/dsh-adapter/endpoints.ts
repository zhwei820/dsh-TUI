/**
 * Extra DeepSeek-compatible routes, one `deepseek-<name>` per entry of the
 * settings document's `endpoints` (../endpointsConfig.ts), each on the
 * upstream native Messages adapter beside the built-in `deepseek-official`.
 *
 * `@deepseek-ai/dsh-llm-deepseek` is resolved from the running profile (as
 * bundled-presets.ts resolves dsh-web-app) and typed structurally here: the
 * dsh CLI ships it, so it is no dependency of this package. A host without
 * it leaves the plugin inert with a warning.
 *
 * ```yaml
 * - id: dsh-tui-endpoints
 *   name: '@deepseek-harness-tui/dsh-tui/endpoints'
 *   inject: [llm]
 * ```
 *
 * @module @deepseek-harness-tui/dsh-tui/endpoints
 */
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type { LlmError, LlmModelInfo } from '@deepseek-ai/dsh-llm'
import { readEndpoints, type EndpointConfig } from '../endpointsConfig.js'

export const name = 'dsh-tui-endpoints'
/** `registerDeepSeekProvider` reads `ctx.llm`; the light profile disables this row (lite-profile.ts). */
export const inject = ['llm']

/** The validated connection as the upstream adapter resolves it; opaque here except `models`. */
interface Connection {
  readonly baseURL: string
  readonly models: readonly { readonly id: string }[]
}

/** The slice of `@deepseek-ai/dsh-llm-deepseek` this plugin calls. */
interface DeepSeekModule {
  resolveAdapterOptions(config: Record<string, unknown>, environment?: { get(name: string): { value: string } | undefined }): Connection
  catalogModelInfo(provider: string, model: Connection['models'][number]): LlmModelInfo
  registerDeepSeekProvider(ctx: Context, provider: string, deps: {
    providerName: string
    options: () => Connection
    resolveAuth: (connection: Connection) => Promise<{ headers: Record<string, string> }>
    discoverModels: (provider: string) => Promise<LlmModelInfo[]>
  }): void
}

interface CredentialsLike {
  resolve(ref: string): Promise<{ value: string } | undefined>
}

/** No launch-environment fallback: every endpoint names its own baseURL. */
const NO_ENVIRONMENT = { get: () => undefined }

type LlmErrorClass = new (message: string, code: string) => LlmError

/**
 * The adapter and the `LlmError` it recognizes, both from the adapter's own
 * resolution: a key failure thrown with another copy's class would surface as
 * TRANSPORT instead of MISSING_CREDENTIAL.
 */
async function loadDeepSeek(ctx: Context): Promise<{ module: DeepSeekModule; LlmError: LlmErrorClass }> {
  const entry = createRequire((ctx as { baseUrl?: string }).baseUrl ?? import.meta.url).resolve('@deepseek-ai/dsh-llm-deepseek')
  const llm = createRequire(entry).resolve('@deepseek-ai/dsh-llm')
  const [module, { LlmError }] = await Promise.all([
    import(pathToFileURL(entry).href) as Promise<DeepSeekModule>,
    import(pathToFileURL(llm).href) as Promise<{ LlmError: LlmErrorClass }>,
  ])
  return { module, LlmError }
}

function adapterConfig(endpoint: EndpointConfig): Record<string, unknown> {
  return {
    baseURL: endpoint.baseURL,
    thinking: 'enabled',
    reasoningEffort: 'max',
    ...(endpoint.models === undefined ? {} : { models: endpoint.models.map(model => ({ inputModalities: ['text'], ...model })) }),
  }
}

/** The key for one endpoint: credential store first, then the launching environment. */
async function resolveKey(ctx: Context, endpoint: EndpointConfig): Promise<string | undefined> {
  const credentials = ctx.get('credentials') as CredentialsLike | undefined
  const stored = credentials === undefined ? undefined : (await credentials.resolve(endpoint.apiKeyEnv))?.value
  const value = stored ?? process.env[endpoint.apiKeyEnv]
  return value === undefined || value.trim() === '' ? undefined : value.trim()
}

export async function apply(ctx: Context): Promise<void> {
  const { endpoints, problems } = readEndpoints()
  for (const problem of problems) ctx.logger.warn(`dsh-tui-endpoints: ${problem} — entry skipped`)
  if (endpoints.length === 0) return
  let deepseek: DeepSeekModule
  let LlmError: LlmErrorClass
  try {
    ({ module: deepseek, LlmError } = await loadDeepSeek(ctx))
  } catch (error) {
    ctx.logger.warn(`dsh-tui-endpoints: @deepseek-ai/dsh-llm-deepseek is not available on this host (${error instanceof Error ? error.message : String(error)})`)
    return
  }
  for (const endpoint of endpoints) {
    let connection: Connection
    try {
      connection = deepseek.resolveAdapterOptions(adapterConfig(endpoint), NO_ENVIRONMENT)
    } catch (error) {
      ctx.logger.warn(`dsh-tui-endpoints: endpoints.${endpoint.name} refused (${error instanceof Error ? error.message : String(error)})`)
      continue
    }
    try {
      deepseek.registerDeepSeekProvider(ctx, endpoint.provider, {
        providerName: endpoint.displayName,
        options: () => connection,
        resolveAuth: async () => {
          const key = await resolveKey(ctx, endpoint)
          if (key === undefined) {
            throw new LlmError(`dsh-tui-endpoints: no API key for route "${endpoint.provider}"; export ${endpoint.apiKeyEnv} or store it in the credential store`, 'MISSING_CREDENTIAL')
          }
          return { headers: { 'x-api-key': key } }
        },
        discoverModels: async provider => {
          if (await resolveKey(ctx, endpoint) === undefined) return []
          return connection.models.map(model => deepseek.catalogModelInfo(provider, model))
        },
      })
    } catch (error) {
      ctx.logger.warn(`dsh-tui-endpoints: route ${endpoint.provider} could not be registered (${error instanceof Error ? error.message : String(error)})`)
    }
  }
}
