import type { Context } from '@deepseek-ai/cordis';
import type { GenerateOptions } from '@deepseek-ai/dsh-llm';
import { type OpenAIWireMode } from './openai-mode.js';
type Call = Pick<GenerateOptions, 'provider' | 'model'>;
interface ScopedMode extends Call {
    mode: OpenAIWireMode;
    verified: boolean;
}
export declare function rewriteOpenAIResponses(input: RequestInfo | URL, init: RequestInit | undefined, rule: ScopedMode | null | undefined): RequestInit | undefined;
/** DSH 0.4 exposes route verification, but no request payload hook. The
 * adapter builds each Responses client after the headers waterfall, so the
 * payload shim need only live while a selected request is in flight. */
export declare function bindOpenAIModeWire(ctx: Context, getMode: (request: Call) => OpenAIWireMode | undefined): void;
export {};
