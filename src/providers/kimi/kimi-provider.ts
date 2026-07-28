import type { CommonCapabilityId } from '../../core/capabilities/types.js';
import { OrchestratorError } from '../../core/errors/orchestrator-error.js';
import type {
  CommonCapabilityRequest,
  LlmProvider,
  ProviderCapabilities,
  ProviderHealth,
  ProviderResponse,
  RuntimeAvailability,
} from '../../core/providers/provider.js';
import type { HttpPostOptions, HttpTransport } from '../../transports/http/http-transport.js';

const COMMON: CommonCapabilityId[] = ['review', 'challenge', 'delegate', 'consult'];
const DEFAULT_BASE_URL = 'https://api.moonshot.ai/v1';
const DEFAULT_MODEL = 'kimi-k2-0711-preview';

export interface KimiProviderOptions {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
}

/**
 * Provider backed by the Moonshot AI (Kimi) HTTP API, which is OpenAI-compatible chat
 * completions — so this mirrors the GLM provider. It reports unavailable without an API key
 * (truthful discovery). Auth/model/request formatting stay inside the provider/transport
 * layer; the secret travels in the Authorization header, never config files or logs. No
 * native Kimi capabilities are verified, so none are advertised (no invented parity).
 */
export class KimiProvider implements LlmProvider {
  readonly id = 'kimi';
  readonly auth = {
    kind: 'env' as const,
    envVar: 'MOONSHOT_API_KEY',
    helpUrl: 'https://platform.moonshot.ai/console/api-keys',
  };

  private readonly capabilities: ProviderCapabilities = { common: [...COMMON], native: [] };
  private readonly baseUrl: string;
  private readonly model: string;

  constructor(
    private readonly transport: HttpTransport,
    private readonly options: KimiProviderOptions = {},
  ) {
    this.baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
    this.model = options.model ?? DEFAULT_MODEL;
  }

  getCapabilities(): ProviderCapabilities {
    return this.capabilities;
  }

  async healthCheck(): Promise<ProviderHealth> {
    return this.options.apiKey
      ? { providerId: this.id, available: true }
      : { providerId: this.id, available: false, reason: 'Moonshot (Kimi) API key not configured' };
  }

  async getRuntimeAvailability(): Promise<RuntimeAvailability> {
    if (this.options.apiKey) return {};
    return { commonUnavailable: [...COMMON] };
  }

  async executeCommon(req: CommonCapabilityRequest): Promise<ProviderResponse> {
    if (!this.options.apiKey) {
      throw new OrchestratorError('PROVIDER_AUTH_FAILED', 'Moonshot (Kimi) API key not configured');
    }
    const options: HttpPostOptions = {
      headers: { Authorization: `Bearer ${this.options.apiKey}` },
      timeoutMs: req.timeoutMs,
      ...(req.signal ? { signal: req.signal } : {}),
    };
    const body = {
      model: this.model,
      messages: [{ role: 'user', content: promptFor(req) }],
    };
    const res = await this.transport.post(`${this.baseUrl}/chat/completions`, body, options);
    if (res.status < 200 || res.status >= 300) {
      throw new OrchestratorError('PROVIDER_EXECUTION_FAILED', `Moonshot API returned ${res.status}`);
    }
    return {
      summary: extractContent(res.json),
      providerStatus: { status: res.status },
    };
  }
}

function extractContent(json: unknown): string {
  const choice = (json as { choices?: { message?: { content?: string } }[] }).choices?.[0];
  return choice?.message?.content?.trim() ?? '';
}

function promptFor(req: CommonCapabilityRequest): string {
  switch (req.type) {
    case 'review':
      return `Perform an independent code review focused on correctness, regressions, security, testing, maintainability, and architecture.\n\n${req.objective}`;
    case 'challenge':
      return `Adversarially challenge the following. Surface hidden assumptions, failure modes, edge cases, and alternatives.\n\n${req.objective}`;
    case 'consult':
      return `Provide a focused second opinion on the following question.\n\n${req.objective}`;
    case 'delegate':
      return req.objective;
  }
}
