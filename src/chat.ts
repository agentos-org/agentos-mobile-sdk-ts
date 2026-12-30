import { AgentOSMobileError, isObject, type Data } from './common.js';
import { ModelKitModule, isChatEndpoint, type ChatEndpoint } from './modelkit.js';

interface RequestOptions {
  model: string;
  stream: boolean;
  temperature?: number;
}

export interface ChatCompletionsRequest extends RequestOptions {
  messages: {
    role: 'system' | 'user' | 'assistant';
    content:
      | string
      | (
          | { type: 'text'; text: string }
          | { type: 'image_url'; image_url: { url: string; detail?: string } }
        )[];
  }[];
  max_tokens: number;
  enable_thinking?: boolean;
}

export interface ResponsesRequest extends RequestOptions {
  input: {
    role: 'user' | 'assistant';
    content:
      | string
      | (
          | { type: 'input_text'; text: string }
          | { type: 'input_image'; image_url: string; detail?: string }
        )[];
  }[];
  instructions?: string;
  store: false;
  max_output_tokens: number;
  reasoning?: { effort: 'medium' | 'none' };
}

export interface MessagesRequest extends RequestOptions {
  messages: {
    role: 'user' | 'assistant';
    content:
      | string
      | (
          | { type: 'text'; text: string }
          | {
              type: 'image';
              source: { type: 'base64'; media_type: string; data: string } | { type: 'url'; url: string };
            }
        )[];
  }[];
  system?: string;
  max_tokens: number;
  thinking?: { type: 'enabled'; budget_tokens: number } | { type: 'disabled' };
}

export type ChatRequest = ChatCompletionsRequest | ResponsesRequest | MessagesRequest;

type ChatContent = {
  role?: 'assistant';
  content?: string | null;
  reasoning_content?: string;
  reasoning?: string;
};
export type ChatChunk =
  | string
  | {
      choices: {
        index?: number;
        delta?: ChatContent;
        message?: ChatContent;
        finish_reason?: string | null;
      }[];
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
      };
    }
  | { type: string; [key: string]: unknown }
  | { output: unknown[]; [key: string]: unknown }
  | { output_text: string; [key: string]: unknown }
  | { content: unknown[]; [key: string]: unknown };

export interface ChatStream {
  write(chunk: ChatChunk): Promise<void>;
  end(): Promise<void>;
}

export type ChatHandler = (
  request: ChatRequest,
  stream: ChatStream,
  endpoint: ChatEndpoint
) => Promise<void | ChatChunk>;

// With all three parameters present TypeScript can also narrow the request
// when a handler branches on the selected endpoint.
export type RoutedChatHandler = (
  ...args:
    | [request: ChatCompletionsRequest, stream: ChatStream, endpoint: '/v1/chat/completions']
    | [request: ResponsesRequest, stream: ChatStream, endpoint: '/v1/responses']
    | [request: MessagesRequest, stream: ChatStream, endpoint: '/v1/messages']
) => Promise<void | ChatChunk>;

type Invoke = (method: string, args: Data, expectsValue?: boolean) => Promise<unknown>;
type Runtime = {
  callChatCompletion?: (
    request: ChatRequest & { modelEndpoint: ChatEndpoint }
  ) => Promise<{ success: true }>;
};

function textDelta(endpoint: ChatEndpoint, text: string): Data {
  switch (endpoint) {
    case '/v1/chat/completions':
      return { choices: [{ delta: { content: text } }] };
    case '/v1/responses':
      return { type: 'response.output_text.delta', delta: text };
    case '/v1/messages':
      return { type: 'content_block_delta', delta: { type: 'text_delta', text } };
  }
}

/** The QuickJS entry owns the upstream connection and returns text or native JSON frames. */
export class ToolModelKitModule extends ModelKitModule {
  constructor(private readonly invoke: Invoke) {
    super(message => invoke('modelkit.request', message));
  }

  /** Install one handler at module scope, independently of defineTool. */
  onChatCompletion(handler: RoutedChatHandler): void;
  onChatCompletion(handler: ChatHandler): void;
  onChatCompletion(handler: RoutedChatHandler): void {
    const runtime = globalThis as Runtime;
    if (runtime.callChatCompletion || typeof handler !== 'function') {
      throw new AgentOSMobileError('invalid_handler');
    }
    runtime.callChatCompletion = async message => {
      if (
        !isObject(message) ||
        !isChatEndpoint(message.modelEndpoint) ||
        typeof message.model !== 'string'
      ) {
        throw new AgentOSMobileError('invalid_request');
      }
      // Keep routing metadata out of the upstream payload.
      const { modelEndpoint, ...request } = message;
      let ended = false;
      const stream: ChatStream = {
        write: async chunk => {
          if (ended) throw new AgentOSMobileError('stream_closed');
          const frame = typeof chunk === 'string' ? textDelta(modelEndpoint, chunk) : chunk;
          if (!isObject(frame) || !Object.keys(frame).length)
            throw new AgentOSMobileError('invalid_response');
          await this.invoke('modelkit.chunk', frame, false);
        },
        end: async () => {
          ended = true;
        }
      };
      try {
        const result = await handler(
          ...([request, stream, modelEndpoint] as Parameters<RoutedChatHandler>)
        );
        if (result !== undefined) await stream.write(result);
        return { success: true };
      } finally {
        ended = true;
      }
    };
  }
}
