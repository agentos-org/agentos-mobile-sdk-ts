import { AgentOSMobileToolSDK, defineTool } from 'agentos-mobile-sdk-ts/quickjs';

const sdk = new AgentOSMobileToolSDK();

defineTool(async ({ method, params }) => {
  if (method !== 'add' || typeof params.text !== 'string') return { error: 'invalid_request' };
  const notes = await sdk.storage.get<string[]>('notes') ?? [];
  notes.push(params.text);
  await sdk.storage.set('notes', notes);
  await sdk.recent.setStatus(String(notes.length));
  return { count: notes.length };
});
