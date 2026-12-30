export type Data = Record<string, unknown>;

export class AgentOSMobileError extends Error {
  constructor(readonly code: string | number, message = String(code)) {
    super(message);
    this.name = 'AgentOSMobileError';
  }
}

export function isObject(value: unknown): value is Data {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function isValidStatus(text: string | null): boolean {
  return text === null || (typeof text === 'string' && text.length <= 128);
}
