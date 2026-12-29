/** Plugin-owned row field. Absence inherits the endpoint's default mode. */
export declare const MODE_FIELD = "openaiReasoningMode";
export declare const OPENAI_BASE_URL = "https://api.openai.com/v1";
export declare const OPENAI_RESPONSES_URL = "https://api.openai.com/v1/responses";
export type OpenAIReasoningMode = 'standard' | 'pro';
/** A configured official model can need legacy effort repair even with no mode override. */
export type OpenAIWireMode = OpenAIReasoningMode | 'inherit';
export declare function parseOpenAIReasoningMode(value: unknown): OpenAIReasoningMode | undefined;
export declare function isOpenAIReasoningModeModel(model: unknown): model is string;
export declare function isOfficialOpenAIBaseURL(value: unknown): boolean;
/** Only stock openai inherits a known official endpoint and wire protocol. */
export declare function supportsOpenAIReasoningMode(model: string, api?: string, baseURL?: string, route?: string): boolean;
/** Reads exactly the model used by this DSH request, not a label or alias. */
export declare function modeForCall(section: unknown, route: string, model: string): OpenAIWireMode | undefined;
