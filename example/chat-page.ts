import { AgentOSMobileSDK, ModelTask } from 'agentos-mobile-sdk-ts';

const sdk = new AgentOSMobileSDK();

// Call from the foreground page each time the mini program opens.
export async function registerChat() {
  return sdk.modelkit.registerAppModel({
    request: {
      name: 'demo-chat',
      task: ModelTask.chat,
      modelEndpoints: ['/v1/responses'],
      capabilities: { stream: true }
    }
  });
}
