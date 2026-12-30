import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AgentOSMobileSDK, ModelTask } from 'agentos-mobile-sdk-ts';
import { AgentOSMobileToolSDK } from 'agentos-mobile-sdk-ts/quickjs';

const root = '/modelkit/app-models';
const registration = {
  name: 'demo', task: ModelTask.chat, modelEndpoints: ['/v1/responses', '/v1/messages'],
  capabilities: { stream: true, reasoning: false, tool_call: false },
  input: ['text', 'image'], output: ['text']
};
const id = 'custom:app:one/two';
const target = { modelId: id };
const model = {
  ...registration, id, source: 'app', isAppModel: true, isDisabled: false,
  appBundleId: 'org.example.demo', appName: 'Demo', alias: '', description: '',
  contextWindowSize: 4096, maxOutputTokens: 4096
};

function page(request) {
  return new AgentOSMobileSDK({ host: { bridge: { request } } });
}

function tool(dispatch) {
  return new AgentOSMobileToolSDK({
    request: async (method, json) => JSON.stringify(dispatch(method, JSON.parse(json)))
  });
}

for (const entry of ['page', 'quickjs']) {
  test(entry + ' manages its own app models and preserves partial updates', async () => {
    const calls = [];
    const ids = new Set();
    function handle(request) {
      calls.push(request);
      if (request.method === 'GET') return [model];
      if (request.method === 'POST' && request.path === root) return { success: true, id, updated: false };
      return { success: true };
    }
    const sdk = entry === 'page' ? page(async ({ id, protocol, protocolVersion, ...request }) => {
      assert.equal(protocol, 'agentos.web.bridge');
      assert.equal(protocolVersion, '1.0');
      assert.ok(id && !ids.has(id));
      ids.add(id);
      return { id, status: 200, ok: true, body: handle(request) };
    }) : tool((method, request) => {
      assert.equal(method, 'modelkit.request');
      return { value: handle(request) };
    });
    const kit = sdk.modelkit;
    assert.deepEqual(await kit.registerAppModel({ request: {
      ...registration, modelEndpoints: [' /v1/responses ', '/v1/messages', '/v1/responses']
    } }), { success: true, id, updated: false });
    assert.deepEqual(await kit.listAppModels(), [model]);
    await kit.updateAppModel({ ...target, request: { alias: 'Demo' } });
    await kit.updateAppModel({ ...target, request: { modelEndpoints: ['/v1/chat/completions'] } });
    await kit.toggleAppModel(target);
    await kit.unregisterAppModel(target);
    const path = root + '/custom%3Aapp%3Aone%2Ftwo';
    assert.deepEqual(calls, [
      { method: 'POST', path: root, body: registration },
      { method: 'GET', path: root },
      { method: 'PUT', path, body: { alias: 'Demo' } },
      { method: 'PUT', path, body: { modelEndpoints: ['/v1/chat/completions'] } },
      { method: 'POST', path: path + '/toggle' },
      { method: 'DELETE', path }
    ]);
  });

  test(entry + ' rejects connection details and obsolete or invalid metadata before transport', async () => {
    let count = 0;
    const send = () => { count++; };
    const kit = (entry === 'page' ? page(send) : tool(send)).modelkit;
    for (const request of [
      { apiKey: 'secret' }, { baseUrl: 'https://example.com' }, { headers: { auth: 'secret' } },
      { endpointProtocol: '/v1/messages' }, { protocol: 'messages' }, { task: 'embedding' },
      { capabilities: { apiKey: 'secret' } }, { capabilities: { tool_call: true } },
      { name: '' }, { modelEndpoints: '/v1/messages' }, { modelEndpoints: [] },
      { modelEndpoints: ['/v1/chat/completions', '/v1/embeddings'] },
      { modelEndpoints: ['/v1/response'] }, { modelEndpoints: ['https://example.com/v1/messages'] },
      { input: ['text', { secret: true }] }, { output: ['image'] }, { alias: { apiKey: 'secret' } }
    ]) {
      await assert.rejects(kit.registerAppModel({ request: { ...registration, ...request } }));
      await assert.rejects(kit.updateAppModel({ ...target, request }));
    }
    await assert.rejects(kit.registerAppModel({ request: { name: 'demo' } }), { code: 'invalid_arguments' });
    await assert.rejects(kit.toggleAppModel({ modelId: '' }), { code: 'invalid_arguments' });
    assert.equal(count, 0);
  });
}

test('management validates the bridge envelope, model results and permission failures', async () => {
  const bridge = page(async () => ({ id: 'other', status: 200, ok: true, body: [] }));
  assert.equal(bridge.modelkit.onChatCompletion, undefined);
  await assert.rejects(bridge.modelkit.listAppModels(), { code: 'invalid_response' });
  const denied = page(async ({ id }) => ({ id, status: 403, ok: false, error: { code: 'permission_denied' } }));
  await assert.rejects(denied.modelkit.registerAppModel({ request: registration }), { code: 'permission_denied' });
  const noPage = tool(() => ({ error: 'foreground_required' }));
  await assert.rejects(noPage.modelkit.listAppModels(), { code: 'foreground_required' });
  for (const value of [null, {}, { success: true }, [{ ...model, modelEndpoints: [] }]]) {
    const kit = tool(() => ({ value })).modelkit;
    await assert.rejects(kit.registerAppModel({ request: registration }), { code: 'invalid_response' });
    await assert.rejects(kit.listAppModels(), { code: 'invalid_response' });
  }
});

const content = [{ role: 'user', content: 'hello' }];
for (const [endpoint, fields, frame, full] of [
  ['/v1/chat/completions', { messages: content, max_tokens: 200 },
    { choices: [{ delta: { content: '你好' } }] }, { choices: [{ message: { content: 'ok' } }] }],
  ['/v1/responses', { input: content, max_output_tokens: 200, store: false },
    { type: 'response.output_text.delta', delta: '你好' }, { output_text: 'ok' }],
  ['/v1/messages', { messages: content, system: 'chat', max_tokens: 200 },
    { type: 'content_block_delta', delta: { type: 'text_delta', text: '你好' } },
    { type: 'message', content: [{ type: 'text', text: 'ok' }] }]
]) {
  test('QuickJS routes ' + endpoint + ' with text, JSON and complete replies', async t => {
    t.after(() => { delete globalThis.callChatCompletion; });
    const frames = [];
    const sdk = tool((method, frame) => {
      assert.equal(method, 'modelkit.chunk');
      frames.push(frame);
      return { value: null };
    });
    const body = { model: 'demo', ...fields };
    let saved;
    sdk.modelkit.onChatCompletion(async (request, stream, path) => {
      assert.equal(path, endpoint);
      assert.deepEqual(request, { ...body, stream: request.stream });
      if (!request.stream) return full;
      saved = stream;
      await stream.write('你好');
      await stream.write(frame);
      await stream.end();
    });
    assert.throws(() => sdk.modelkit.onChatCompletion(async () => ''), { code: 'invalid_handler' });
    for (const stream of [true, false]) {
      assert.deepEqual(await globalThis.callChatCompletion({ ...body, stream, modelEndpoint: endpoint }), { success: true });
    }
    await assert.rejects(saved.write('late'), { code: 'stream_closed' });
    await assert.rejects(globalThis.callChatCompletion({ ...body, stream: true }), { code: 'invalid_request' });
    assert.deepEqual(frames, [frame, frame, full]);
  });
}

test('chat pulls UTF-8 only on demand through the QuickJS host, stopping at null', async t => {
  t.after(() => { delete globalThis.callChatCompletion; delete globalThis.__vitulHost; });
  const calls = [];
  const chunks = ['hello', '你好', null];
  const sdk = new AgentOSMobileToolSDK();
  globalThis.__vitulHost = async (method, json) => {
    calls.push([method, JSON.parse(json)]);
    if (method === 'http.stream') return JSON.stringify({ value: { status: 200 } });
    if (method === 'http.read') return JSON.stringify({ value: chunks.shift() });
    if (method === 'modelkit.chunk') return JSON.stringify({ value: null });
    assert.fail('unexpected call');
  };
  const url = 'https://example.org';
  sdk.modelkit.onChatCompletion(async (request, stream, endpoint) => {
    const response = await sdk.http.stream(url + endpoint, { method: 'POST', body: JSON.stringify(request) });
    assert.equal(response.status, 200);
    assert.equal(calls.length, 1);
    for await (const text of response.body) await stream.write(text);
  });
  const payload = { model: 'demo', input: content, stream: true };
  await globalThis.callChatCompletion({ ...payload, modelEndpoint: '/v1/responses' });
  assert.deepEqual(calls, [
    ['http.stream', { url: url + '/v1/responses', method: 'POST', body: JSON.stringify(payload) }],
    ['http.read', {}], ['modelkit.chunk', { type: 'response.output_text.delta', delta: 'hello' }],
    ['http.read', {}], ['modelkit.chunk', { type: 'response.output_text.delta', delta: '你好' }],
    ['http.read', {}]
  ]);
  const denied = tool(() => ({ error: 'domain_denied' }));
  await assert.rejects(denied.http.stream(url), { code: 'domain_denied' });
  const bad = tool(() => ({ value: { status: 200 } }));
  const response = await bad.http.stream(url);
  await assert.rejects(response.body.next(), { code: 'invalid_response' });
});
