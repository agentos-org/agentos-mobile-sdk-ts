import { AgentOSMobileSDK } from 'agentos-mobile-sdk-ts';

const sdk = new AgentOSMobileSDK();

export async function addNote(text: string) {
  const result = await sdk.opentool.call<{ count: number }>('add', { text });
  sdk.recent.setStatus(String(result.count));
  return result.count;
}
