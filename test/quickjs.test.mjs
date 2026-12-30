import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AgentOSMobileToolSDK, defineTool } from 'agentos-mobile-sdk-ts/quickjs';

function sdkFor(dispatch) {
  return new AgentOSMobileToolSDK({
    request: async (method, payload) => JSON.stringify(dispatch(method, JSON.parse(payload)))
  });
}

test('storage and private files preserve values, unicode and method names', async () => {
  const calls = [];
  const sdk = sdkFor((method, args) => {
    calls.push([method, args]);
    return { value: ({ 'storage.get': [1, '甲'], 'fs.readText': '甲' })[method] ?? null };
  });
  await sdk.storage.set('key', [1, '甲']);
  assert.deepEqual(await sdk.storage.get('key'), [1, '甲']);
  await sdk.storage.remove('key');
  await sdk.fs.writeText('draft.md', '甲');
  assert.equal(await sdk.fs.readText('draft.md'), '甲');
  await sdk.fs.remove('draft.md');
  assert.deepEqual(calls, [
    ['storage.set', { key: 'key', value: [1, '甲'] }], ['storage.get', { key: 'key' }],
    ['storage.remove', { key: 'key' }], ['fs.writeText', { path: 'draft.md', text: '甲' }],
    ['fs.readText', { path: 'draft.md' }], ['fs.remove', { path: 'draft.md' }]
  ]);
});

test('user files use opaque handles and let the host report cancellation', async () => {
  const calls = [];
  const sdk = sdkFor((method, args) => {
    calls.push([method, args]);
    return { value: ({
      'file.pick': { handle: 'h', name: 'file.md' }, 'file.save': { name: 'new.md' },
      'file.readText': 'hello'
    })[method] ?? null };
  });
  const picked = await sdk.file.pick();
  assert.equal(await sdk.file.readText(picked.handle), 'hello');
  await sdk.file.writeText(picked.handle, 'hi');
  assert.deepEqual(await sdk.file.save('draft.md', 'hi'), { name: 'new.md' });
  assert.deepEqual(calls, [
    ['file.pick', {}], ['file.readText', { handle: 'h' }],
    ['file.writeText', { handle: 'h', text: 'hi' }], ['file.save', { name: 'draft.md', text: 'hi' }]
  ]);
  const cancelled = sdkFor(() => ({ value: null }));
  assert.equal(await cancelled.file.pick(), null);
  assert.equal(await cancelled.file.save('draft.md', 'hello'), null);
});

test('network requests use only the host transport and propagate denials', async () => {
  const url = 'https://example.org/';
  const sdk = sdkFor((method, args) => {
    assert.equal(method, 'http.request');
    assert.deepEqual(args, { url, method: 'POST', body: '{}' });
    return { value: { status: 201, body: 'saved' } };
  });
  assert.deepEqual(await sdk.http.request(url, { method: 'POST', body: '{}' }), { status: 201, body: 'saved' });
  const denied = sdkFor(() => ({ error: 'domain_denied' }));
  await assert.rejects(denied.http.request(url), { code: 'domain_denied' });
});

test('recent updates send only the text and tolerate unsupported hosts', async () => {
  const sent = [];
  const sdk = sdkFor((method, args) => { sent.push([method, args]); return { value: true }; });
  assert.equal(await sdk.recent.setStatus('saved'), true);
  assert.equal(await sdk.recent.setStatus('x'.repeat(129)), false);
  assert.equal(await sdk.recent.setStatus(null), true);
  assert.deepEqual(sent, [['recent.setStatus', { text: 'saved' }], ['recent.setStatus', { text: null }]]);
  for (const error of ['unsupported', 'permission_denied']) {
    assert.equal(await sdkFor(() => ({ error })).recent.setStatus('saved'), false);
  }
  await assert.rejects(sdkFor(() => ({ error: 'expired' })).recent.setStatus('abc'), { code: 'expired' });
});

test('missing hosts, invalid payloads and malformed replies fail cleanly', async () => {
  await assert.rejects(new AgentOSMobileToolSDK().storage.get('key'), { code: 'host_unavailable' });
  const bad = new AgentOSMobileToolSDK({ request: async () => 'invalid' });
  await assert.rejects(bad.storage.get('key'), { code: 'invalid_response' });
  await assert.rejects(bad.storage.set('key', 1n), { code: 'invalid_arguments' });
  await assert.rejects(bad.storage.set('key', undefined), { code: 'invalid_value' });
  for (const response of [null, [], {}, { value: {} }, { value: 1, error: 'bad' }]) {
    await assert.rejects(sdkFor(() => response).file.pick(), { code: 'invalid_response' });
  }
});

test('defineTool installs an asynchronous global handler with the native error contract', async t => {
  assert.equal(globalThis.callTool, undefined);
  t.after(() => { delete globalThis.callTool; delete globalThis.__vitulHost; });
  const sdk = new AgentOSMobileToolSDK();
  const req = { method: 'list', params: { key: 'notes' }, snapshot: {} };
  globalThis.__vitulHost = async () => JSON.stringify({ value: ['draft'] });
  defineTool(async ({ params }) => ({ notes: await sdk.storage.get(params.key) }));
  assert.deepEqual(await globalThis.callTool(req), { notes: ['draft'] });
  globalThis.__vitulHost = async () => JSON.stringify({ error: 'permission_denied' });
  assert.deepEqual(await globalThis.callTool(req), { error: 'permission_denied' });
  assert.deepEqual(await globalThis.callTool({}), { error: 'invalid_request' });
  defineTool(async () => []);
  assert.deepEqual(await globalThis.callTool(req), { error: 'invalid_result' });
});
