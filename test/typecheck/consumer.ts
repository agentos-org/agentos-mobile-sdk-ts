import { AgentOSMobileSDK, ModelTask, type AppModel, type AppModelRegistration, type MobileBridge } from 'agentos-mobile-sdk-ts';
import { AgentOSMobileToolSDK, defineTool, type FileSelection } from 'agentos-mobile-sdk-ts/quickjs';

declare const bridge: MobileBridge;
const page = new AgentOSMobileSDK({ host: { bridge }, timeoutMs: 5000 });
const tool = new AgentOSMobileToolSDK();

export const saved: Promise<{ id: number }> = page.opentool.call('save', { text: 'hello' });
export const sent: boolean = page.recent.setStatus(null);
export const selected: Promise<FileSelection | null> = tool.file.pick();
export const updated: Promise<boolean> = tool.recent.setStatus('saved');
defineTool(async ({ method, params, snapshot }) => ({ method, params, snapshot }));

// @ts-expect-error A page has no access to the tool's host services.
page.storage.get('key');
// @ts-expect-error A tool cannot call a page's bridge.
tool.opentool.call('save');
// @ts-expect-error Only GET and POST are supported.
tool.http.request('https://example.org', { method: 'DELETE' });
// @ts-expect-error Request params must be an object.
page.opentool.call('read', 42);

const chat: AppModelRegistration = {
  name: 'example', task: ModelTask.chat, modelEndpoints: ['/v1/responses', '/v1/messages']
};
export const models: Promise<AppModel[]> = page.modelkit.listAppModels();
export async function register() {
  const { id } = await page.modelkit.registerAppModel({ request: chat });
  await tool.modelkit.updateAppModel({ modelId: id, request: { alias: 'Example' } });
  await page.modelkit.toggleAppModel({ modelId: id });
  await tool.modelkit.unregisterAppModel({ modelId: id });
}

tool.modelkit.onChatCompletion(async (request, stream, endpoint) => {
  if (endpoint === '/v1/responses') {
    await stream.write(request.input[0].role);
    // @ts-expect-error Responses uses input.
    await stream.write(request.messages[0].role);
  } else if (endpoint === '/v1/messages') {
    await stream.write(request.system ?? 'ok');
  } else {
    await stream.write({ choices: [{ delta: { content: request.messages[0].role } }] });
  }
  await stream.end();
});
tool.modelkit.onChatCompletion(async request => request.model);
tool.modelkit.onChatCompletion(async (request, stream) => { await stream.write(request.model); });

// @ts-expect-error QuickJS exclusively owns the callback.
page.modelkit.onChatCompletion(async () => 'ok');
// @ts-expect-error Registration requires modelEndpoints.
page.modelkit.registerAppModel({ request: { name: 'demo' } });
// @ts-expect-error The Mobile host does not accept provider credentials.
page.modelkit.registerAppModel({ request: { ...chat, apiKey: 'secret' } });
// @ts-expect-error Updates cannot set an upstream URL.
tool.modelkit.updateAppModel({ modelId: 'id', request: { baseUrl: 'https://example.org' } });
// @ts-expect-error Only the current endpoint field is supported.
page.modelkit.registerAppModel({ request: { ...chat, endpointProtocol: '/v1/messages' } });
