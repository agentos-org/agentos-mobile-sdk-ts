import { AgentOSMobileError, isObject, type Data } from './common.js';
import type { ModelRequest } from './modelkit.js';

type OpenToolRequest = {
  method: 'POST';
  path: '/opentool/call';
  body: { id: string; jsonrpc: '2.0'; method: string; params: Data };
};

export type BridgeRequest = (OpenToolRequest | ModelRequest) & {
  id: string;
  protocol: 'agentos.web.bridge';
  protocolVersion: '1.0';
};

export interface MobileBridge {
  request(request: BridgeRequest): Promise<unknown>;
  cancel?(id: string): Promise<void> | void;
}

export interface MobilePageHost {
  bridge?: MobileBridge;
  setRecentStatus?(text: string | null): boolean;
}

export interface MobileSDKOptions {
  /** Supply a host in tests or an embedded WebView. By default the host is resolved per call. */
  host?: MobilePageHost;
  /** Client deadline in milliseconds. The native host also enforces its own timeout. */
  timeoutMs?: number;
}

export interface CallOptions {
  signal?: AbortSignal;
}

type MobileWindow = { agentos?: MobilePageHost; agentosMobile?: MobilePageHost };

export function pageHost(): MobilePageHost | undefined {
  if (typeof window === 'undefined') return;
  const { agentos, agentosMobile } = window as MobileWindow;
  return agentos ?? agentosMobile;
}

// Shared across SDK instances because the WebView tracks all pending IDs together.
let sequence = 0;

function bridgeBody(reply: unknown, id: string): unknown {
  if (!isObject(reply) || reply.id !== id) {
    throw new AgentOSMobileError('invalid_response', 'Bridge ID mismatch');
  }
  if (reply.ok !== true || reply.status !== 200) {
    const error = isObject(reply.error) ? reply.error : {};
    const code = typeof error.code === 'string' || typeof error.code === 'number'
      ? error.code : typeof reply.status === 'number' ? reply.status : 'invalid_response';
    throw new AgentOSMobileError(code, typeof error.message === 'string' ? error.message : 'Bridge error');
  }
  return reply.body;
}

function toolResult(body: unknown, id: string): Data {
  if (!isObject(body) || body.jsonrpc !== '2.0' || body.id !== id) {
    throw new AgentOSMobileError('invalid_response', 'Invalid JSON-RPC response');
  }
  if ('error' in body) {
    if (!isObject(body.error) || typeof body.error.code !== 'number' ||
        typeof body.error.message !== 'string' || 'result' in body) {
      throw new AgentOSMobileError('invalid_response');
    }
    throw new AgentOSMobileError(body.error.code, body.error.message);
  }
  if (!isObject(body.result)) throw new AgentOSMobileError('invalid_response', 'Expected an object');
  if (body.result.error) throw new AgentOSMobileError(String(body.result.error));
  return body.result;
}

export class PageBridge {
  private readonly timeoutMs: number;

  constructor(private readonly options: MobileSDKOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? 32000;
    if (!Number.isInteger(this.timeoutMs) || this.timeoutMs < 1 || this.timeoutMs > 2147483647) {
      throw new RangeError('timeoutMs must be a positive 32-bit integer');
    }
  }

  private bridge(): MobileBridge | undefined {
    if (this.options.host) return this.options.host.bridge;
    if (typeof window === 'undefined') return;
    const scope = window as MobileWindow;
    return scope.agentos?.bridge ?? scope.agentosMobile?.bridge;
  }

  isAvailable(): boolean {
    return typeof this.bridge()?.request === 'function';
  }

  async request(message: ModelRequest | { method: string; params: Data }, options: CallOptions = {}): Promise<unknown> {
    const bridge = this.bridge();
    if (typeof bridge?.request !== 'function') {
      throw new AgentOSMobileError('bridge_unavailable', 'AgentOS Mobile bridge unavailable');
    }
    const { signal } = options;
    if (signal?.aborted) throw new AgentOSMobileError('cancelled');
    const id = 'm' + Date.now().toString(36) + '-' + ++sequence;
    const operation: ModelRequest | OpenToolRequest = 'path' in message ? message : {
      method: 'POST', path: '/opentool/call',
      body: { id, jsonrpc: '2.0', method: message.method, params: message.params }
    };
    const request: BridgeRequest = {
      ...operation, id, protocol: 'agentos.web.bridge', protocolVersion: '1.0'
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    try {
      const deadline = new Promise<never>((_, reject) => {
        const stop = (code: string) => {
          reject(new AgentOSMobileError(code));
          // Cancellation is best effort. The original deadline/abort error wins.
          void Promise.resolve().then(() => bridge.cancel?.(id)).catch(() => {});
        };
        timer = setTimeout(() => stop('timeout'), this.timeoutMs);
        onAbort = () => stop('cancelled');
        signal?.addEventListener('abort', onAbort, { once: true });
      });
      const reply = await Promise.race([bridge.request(request), deadline]);
      const body = bridgeBody(reply, id);
      return operation.path === '/opentool/call' ? toolResult(body, id) : body;
    } catch (error) {
      if (error instanceof AgentOSMobileError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      const code = ['timeout', 'cancelled', 'too_large', 'unsupported_request', 'invalid_arguments'].includes(message)
        ? message : 'bridge_error';
      throw new AgentOSMobileError(code, message);
    } finally {
      clearTimeout(timer);
      if (onAbort) signal?.removeEventListener('abort', onAbort);
    }
  }
}

export class OpenToolModule {
  private readonly transport: PageBridge;

  constructor(options: MobileSDKOptions | PageBridge = {}) {
    this.transport = options instanceof PageBridge ? options : new PageBridge(options);
  }

  isAvailable(): boolean {
    return this.transport.isAvailable();
  }

  async call<T = Data>(method: string, params: Data = {}, options: CallOptions = {}): Promise<T> {
    if (typeof method !== 'string' || !method || !isObject(params)) {
      throw new AgentOSMobileError('invalid_arguments');
    }
    return await this.transport.request({ method, params }, options) as T;
  }
}
