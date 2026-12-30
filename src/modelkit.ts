import { AgentOSMobileError, isObject } from './common.js';

export const ModelTask = { chat: 'chat' } as const;
const chatEndpoints = ['/v1/chat/completions', '/v1/responses', '/v1/messages'] as const;

export type ChatEndpoint = (typeof chatEndpoints)[number];

export function isChatEndpoint(path: unknown): path is ChatEndpoint {
  return chatEndpoints.some(endpoint => endpoint === path);
}

export interface AppModelRegistration {
  name: string;
  /** Non-empty list of chat endpoint paths. Chat Completions takes priority. */
  modelEndpoints: string[];
  task?: 'chat';
  alias?: string;
  description?: string;
  input?: ('text' | 'image')[];
  output?: 'text'[];
  capabilities?: { stream?: boolean; reasoning?: boolean; tool_call?: false };
  contextWindowSize?: number;
  maxOutputTokens?: number;
}

export type AppModelUpdate = Partial<AppModelRegistration>;
export type AppModel = Required<AppModelRegistration> & {
  id: string;
  source: 'app';
  isAppModel: true;
  appBundleId: string;
  appName: string;
  isDisabled: boolean;
};
export type AppModelWriteResult = {
  success: boolean;
  id?: string;
  updated?: boolean;
};
type Target = { modelId: string };

const route = '/modelkit/app-models';
type ModelPath = `${typeof route}/${string}`;

export type ModelRequest =
  | { method: 'GET'; path: typeof route }
  | { method: 'POST'; path: typeof route; body: AppModelRegistration }
  | { method: 'PUT'; path: ModelPath; body: AppModelUpdate }
  | { method: 'POST' | 'DELETE'; path: ModelPath };

function invalid(code = 'invalid_arguments'): never {
  throw new AgentOSMobileError(code);
}

function target(id: string): ModelPath {
  if (typeof id !== 'string' || !id) invalid();
  return `${route}/${encodeURIComponent(id)}`;
}

// Copy only metadata, including nested values. JS callers may bypass the
// TypeScript declarations. Never forward provider URLs, headers or keys.
function metadata(request: AppModelUpdate): AppModelUpdate {
  if (!isObject(request)) invalid();
  const body: AppModelUpdate = {};
  for (const [key, value] of Object.entries(request)) {
    switch (key) {
      case 'name':
      case 'alias':
      case 'description':
        if (typeof value !== 'string' || (key === 'name' && !value.trim())) invalid();
        body[key] = value;
        break;
      case 'task':
        if (value !== 'chat') invalid('unsupported_task');
        body.task = value;
        break;
      case 'modelEndpoints': {
        if (!Array.isArray(value) || !value.length) invalid();
        const paths = new Set<string>();
        for (const item of value) {
          const path = typeof item === 'string' ? item.trim() : '';
          if (!isChatEndpoint(path)) invalid('unsupported_endpoint');
          paths.add(path);
        }
        body.modelEndpoints = [...paths];
        break;
      }
      case 'input': {
        if (!Array.isArray(value)) invalid('unsupported_modality');
        const input = [...value];
        if (
          !input.includes('text') ||
          !input.every((item): item is 'text' | 'image' => item === 'text' || item === 'image')
        )
          invalid('unsupported_modality');
        body.input = input;
        break;
      }
      case 'output':
        if (!Array.isArray(value) || value.length !== 1 || value[0] !== 'text')
          invalid('unsupported_modality');
        body.output = ['text'];
        break;
      case 'capabilities': {
        if (!isObject(value)) invalid();
        const entries = Object.entries(value);
        if (
          entries.some(
            ([k, v]) =>
              !['stream', 'reasoning', 'tool_call'].includes(k) ||
              typeof v !== 'boolean' ||
              (k === 'tool_call' && v)
          )
        )
          invalid('unsupported_capability');
        body.capabilities = Object.fromEntries(entries);
        break;
      }
      case 'contextWindowSize':
      case 'maxOutputTokens':
        if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 0x7fffffff)
          invalid();
        body[key] = value;
        break;
      default:
        invalid();
    }
  }
  return body;
}

function isAppModel(value: unknown): value is AppModel {
  return (
    isObject(value) &&
    value.source === 'app' &&
    value.isAppModel === true &&
    typeof value.id === 'string' &&
    !!value.id &&
    typeof value.name === 'string' &&
    value.task === 'chat' &&
    typeof value.isDisabled === 'boolean' &&
    Array.isArray(value.modelEndpoints) &&
    value.modelEndpoints.length > 0 &&
    value.modelEndpoints.every(isChatEndpoint)
  );
}

/** Foreground operations for the calling application's own chat models. */
export class ModelKitModule {
  constructor(private readonly send: (request: ModelRequest) => Promise<unknown>) {}

  private async write(request: ModelRequest): Promise<AppModelWriteResult> {
    const result = await this.send(request);
    if (!isObject(result) || result.success !== true) invalid('invalid_response');
    return result as AppModelWriteResult;
  }

  async registerAppModel({ request }: { request: AppModelRegistration }) {
    const body = metadata(request);
    const { name, modelEndpoints } = body;
    if (!name || !modelEndpoints) invalid();
    const { id, updated } = await this.write({
      method: 'POST',
      path: route,
      body: { ...body, name, modelEndpoints }
    });
    if (typeof id !== 'string' || !id || typeof updated !== 'boolean') invalid('invalid_response');
    return { success: true, id, updated };
  }

  async listAppModels(): Promise<AppModel[]> {
    const result = await this.send({ method: 'GET', path: route });
    if (!Array.isArray(result) || !result.every(isAppModel)) invalid('invalid_response');
    return result;
  }

  async updateAppModel({ modelId, request }: Target & { request: AppModelUpdate }) {
    return this.write({ method: 'PUT', path: target(modelId), body: metadata(request) });
  }

  async toggleAppModel({ modelId }: Target) {
    return this.write({ method: 'POST', path: `${target(modelId)}/toggle` });
  }

  async unregisterAppModel({ modelId }: Target) {
    return this.write({ method: 'DELETE', path: target(modelId) });
  }
}
