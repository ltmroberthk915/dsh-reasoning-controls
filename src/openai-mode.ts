import { isRecord, modelsOf, routeFactsOf } from './shared.js'

/** Plugin-owned row field. Absence inherits the endpoint's default mode. */
export const MODE_FIELD = 'openaiReasoningMode'
export const OPENAI_BASE_URL = 'https://api.openai.com/v1'
export const OPENAI_RESPONSES_URL = `${OPENAI_BASE_URL}/responses`

export type OpenAIReasoningMode = 'standard' | 'pro'
/** A configured official model can need legacy effort repair even with no mode override. */
export type OpenAIWireMode = OpenAIReasoningMode | 'inherit'

export function parseOpenAIReasoningMode(value: unknown): OpenAIReasoningMode | undefined {
  return value === 'standard' || value === 'pro' ? value : undefined
}

export function isOpenAIReasoningModeModel(model: unknown): model is string {
  return model === 'gpt-6.2-sol' || model === 'gpt-6.2-astra'
}

export function isOfficialOpenAIBaseURL(value: unknown): boolean {
  return value === OPENAI_BASE_URL || value === `${OPENAI_BASE_URL}/`
}

/** Only stock openai inherits a known official endpoint and wire protocol. */
export function supportsOpenAIReasoningMode(model: string, api?: string, baseURL?: string, route?: string): boolean {
  if (!isOpenAIReasoningModeModel(model)) return false
  const protocol = api ?? (route === 'openai' ? 'openai-responses' : undefined)
  const base = baseURL ?? (route === 'openai' ? OPENAI_BASE_URL : undefined)
  return protocol === 'openai-responses' && isOfficialOpenAIBaseURL(base)
}

/** Reads exactly the model used by this DSH request, not a label or alias. */
export function modeForCall(section: unknown, route: string, model: string): OpenAIWireMode | undefined {
  if (!isRecord(section)) return undefined
  const providers = section['providers']
  if (!isRecord(providers) || !Object.hasOwn(providers, route)) return undefined
  const { api, baseURL } = routeFactsOf(providers, route)
  if (!supportsOpenAIReasoningMode(model, api, baseURL, route)) return undefined
  const entry = modelsOf(providers, route).find(row => row['id'] === model)
  return entry ? parseOpenAIReasoningMode(entry[MODE_FIELD]) ?? 'inherit' : undefined
}
