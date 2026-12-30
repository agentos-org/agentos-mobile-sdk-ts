import { AgentOSMobileError, isObject, isValidStatus, type Data } from './common.js';
import { ToolModelKitModule } from './chat.js';

export { ModelKitModule, ModelTask, type AppModel, type AppModelRegistration,
  type AppModelUpdate, type AppModelWriteResult, type ChatEndpoint, type ModelRequest } from './modelkit.js';
export { ToolModelKitModule, type ChatCompletionsRequest, type ResponsesRequest, type MessagesRequest,
  type ChatRequest, type ChatChunk, type ChatStream, type ChatHandler, type RoutedChatHandler } from './chat.js';
export { AgentOSMobileError, type Data } from './common.js';

export interface ToolRequest {
  method: string;
  params: Data;
  snapshot: Data;
}

export type ToolHandler = (request: ToolRequest) => Promise<Data>;
export type HostRequest = (method: string, args: string) => Promise<string>;
export interface FileSelection { handle: string; name: string }
export interface HttpOptions { method?: 'GET' | 'POST'; body?: string }
export interface HttpResponse { status: number; body: string }

export interface HttpStreamResponse { status: number; body: AsyncIterable<string> }

type Runtime = typeof globalThis & { __vitulHost?: HostRequest; callTool?: ToolHandler };

function invalidReply(): never {
  throw new AgentOSMobileError('invalid_response');
}

function textReply(value: unknown): string {
  return typeof value === 'string' ? value : invalidReply();
}

/** Only the tool entry installs callTool. Importing the SDK has no side effects. */
export function defineTool(handler: ToolHandler): void {
  (globalThis as Runtime).callTool = async request => {
    try {
      if (!isObject(request) || typeof request.method !== 'string' ||
          !isObject(request.params) || !isObject(request.snapshot)) {
        throw new AgentOSMobileError('invalid_request');
      }
      const result = await handler(request);
      if (!isObject(result)) throw new AgentOSMobileError('invalid_result');
      return result;
    } catch (error) {
      if (error instanceof AgentOSMobileError) return { error: String(error.code) };
      return { error: error instanceof Error ? error.message : 'tool_failed' };
    }
  };
}

/** QuickJS host APIs. The host checks the active session and grants on each call. */
export class AgentOSMobileToolSDK {
  constructor(private readonly options: { request?: HostRequest } = {}) {}

  private async invoke(method: string, args: Data, expectsValue = true): Promise<unknown> {
    const request = this.options.request ?? (globalThis as Runtime).__vitulHost;
    if (typeof request !== 'function') throw new AgentOSMobileError('host_unavailable');
    let payload: string;
    try {
      payload = JSON.stringify(args);
    } catch {
      throw new AgentOSMobileError('invalid_arguments');
    }
    const raw = await request(method, payload);
    let reply: unknown;
    try {
      reply = JSON.parse(raw);
    } catch {
      return invalidReply();
    }
    if (!isObject(reply)) return invalidReply();
    if ('error' in reply) {
      if (typeof reply.error !== 'string' || !reply.error || 'value' in reply) return invalidReply();
      throw new AgentOSMobileError(reply.error);
    }
    if (expectsValue && !('value' in reply)) return invalidReply();
    return reply.value;
  }

  readonly modelkit = new ToolModelKitModule(this.invoke.bind(this));

  readonly storage = {
    get: async <T = unknown>(key: string): Promise<T | null> =>
      await this.invoke('storage.get', { key }) as T | null,
    set: async (key: string, value: unknown): Promise<void> => {
      if (value === undefined) throw new AgentOSMobileError('invalid_value');
      await this.invoke('storage.set', { key, value }, false);
    },
    remove: async (key: string): Promise<void> => {
      await this.invoke('storage.remove', { key }, false);
    }
  };

  readonly fs = {
    readText: async (path: string): Promise<string> =>
      textReply(await this.invoke('fs.readText', { path })),
    writeText: async (path: string, text: string): Promise<void> => {
      await this.invoke('fs.writeText', { path, text }, false);
    },
    remove: async (path: string): Promise<void> => {
      await this.invoke('fs.remove', { path }, false);
    }
  };

  readonly file = {
    pick: async (): Promise<FileSelection | null> => {
      const result = await this.invoke('file.pick', {});
      if (result === null) return null;
      if (!isObject(result)) return invalidReply();
      return { handle: textReply(result.handle), name: textReply(result.name) };
    },
    save: async (name: string, text: string): Promise<{ name: string } | null> => {
      const result = await this.invoke('file.save', { name, text });
      if (result === null) return null;
      if (!isObject(result)) return invalidReply();
      return { name: textReply(result.name) };
    },
    readText: async (handle: string): Promise<string> =>
      textReply(await this.invoke('file.readText', { handle })),
    writeText: async (handle: string, text: string): Promise<void> => {
      await this.invoke('file.writeText', { handle, text }, false);
    }
  };

  private async *readBody(): AsyncGenerator<string> {
    while (true) {
      const chunk = await this.invoke('http.read', {});
      if (chunk === null) return;
      yield textReply(chunk);
    }
  }

  private async httpResponse(operation: 'http.request' | 'http.stream', url: string, { method, body }: HttpOptions) {
    const value = await this.invoke(operation, { url, method, body });
    if (!isObject(value) || typeof value.status !== 'number' || !Number.isInteger(value.status)) {
      return invalidReply();
    }
    return { status: value.status, body: value.body };
  }

  readonly http = {
    request: async (url: string, options: HttpOptions = {}): Promise<HttpResponse> => {
      const { status, body } = await this.httpResponse('http.request', url, options);
      return { status, body: textReply(body) };
    },
    /** Available inside a model callback. Each iteration pulls one UTF-8 chunk. */
    stream: async (url: string, options: HttpOptions = {}): Promise<HttpStreamResponse> => {
      const { status } = await this.httpResponse('http.stream', url, options);
      return { status, body: this.readBody() };
    }
  };

  readonly recent = {
    setStatus: async (text: string | null): Promise<boolean> => {
      if (!isValidStatus(text)) return false;
      try {
        const value = await this.invoke('recent.setStatus', { text });
        return typeof value === 'boolean' ? value : invalidReply();
      } catch (error) {
        // Hosts predating recent cards may deny this optional operation.
        if (error instanceof AgentOSMobileError &&
          (error.code === 'unsupported' || error.code === 'permission_denied')) return false;
        throw error;
      }
    }
  };
}
