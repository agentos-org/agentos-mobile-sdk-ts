import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { AgentOSMobileSDK, AgentOSMobileError } from 'agentos-mobile-sdk-ts';

function reply({ id, body }) {
  return { id, ok: true, status: 200, body: { id, jsonrpc: '2.0', result: body.params } };
}

function page(request, options = {}) {
  return new AgentOSMobileSDK({ host: { bridge: { request } }, ...options });
}

test('the bridge is resolved per call, including the Mobile alias, with no HTTP fallback', async t => {
  const fetch = globalThis.fetch;
  t.after(() => { delete globalThis.window; globalThis.fetch = fetch; });
  globalThis.fetch = () => assert.fail('unexpected HTTP request');
  const sdk = new AgentOSMobileSDK();
  assert.equal(sdk.opentool.isAvailable(), false);
  assert.equal(sdk.recent.setStatus('draft'), false);
  await assert.rejects(sdk.opentool.call('read'), { code: 'bridge_unavailable' });
  assert.throws(() => sdk.system.getLayout(), { code: 'webview_unavailable' });

  globalThis.window = { agentosMobile: { bridge: { request: async req => reply(req) } } };
  assert.equal(sdk.opentool.isAvailable(), true);
  assert.deepEqual(await sdk.opentool.call('echo', { n: 2 }), { n: 2 });
  window.agentos = { bridge: { request: async () => { throw Error('unsupported_request'); } } };
  await assert.rejects(sdk.opentool.call('read'), { code: 'unsupported_request' });
});

test('concurrent clients share a unique ID space and send only the Mobile OpenTool envelope', async () => {
  const ids = new Set();
  const request = async req => {
    assert.equal(ids.has(req.id), false);
    ids.add(req.id);
    assert.deepEqual(req, {
      id: req.id, protocol: 'agentos.web.bridge', protocolVersion: '1.0',
      method: 'POST', path: '/opentool/call',
      body: { id: req.id, jsonrpc: '2.0', method: 'list', params: {} }
    });
    return reply(req);
  };
  const sdk = page(request);
  await Promise.all([sdk, sdk, page(request)].map(client => client.opentool.call('list')));
  await assert.rejects(sdk.opentool.call('list', []), { code: 'invalid_arguments' });
  assert.equal(ids.size, 3);
});

test('invalid bridge IDs, RPC IDs, versions and non-object results fail closed', async () => {
  for (const change of [
    r => ({ ...r, id: 'other' }),
    r => ({ ...r, body: { ...r.body, id: 'other' } }),
    r => ({ ...r, body: { ...r.body, jsonrpc: '1.0' } }),
    r => ({ ...r, body: { ...r.body, result: [] } }),
    r => ({ ...r, body: { ...r.body, result: null } }),
    r => ({ ...r, body: { ...r.body, error: { code: -1, message: 'denied' } } }),
    () => null
  ]) {
    const sdk = page(async req => change(reply(req)));
    await assert.rejects(sdk.opentool.call('ping'), { code: 'invalid_response' });
  }
});

test('bridge, RPC and tool errors retain their codes', async () => {
  for (const [respond, code] of [
    [id => ({ id, ok: false, status: 403, error: { code: 'forbidden', message: 'no' } }), 'forbidden'],
    [id => ({ id, ok: false, status: 429 }), 429],
    [id => ({ id, ok: true, status: 200, body: { id, jsonrpc: '2.0', error: { code: -32601, message: 'unknown' } } }), -32601],
    [id => ({ id, ok: true, status: 200, body: { id, jsonrpc: '2.0', result: { error: 'permission_denied' } } }), 'permission_denied']
  ]) {
    await assert.rejects(page(async req => respond(req.id)).opentool.call('read'),
      err => err instanceof AgentOSMobileError && err.code === code);
  }
});

test('timeouts and aborts cancel only the outstanding request and remove listeners', async () => {
  const sent = [], cancelled = [];
  const bridge = {
    request({ id }) { sent.push(id); return new Promise(() => {}); },
    cancel(id) { cancelled.push(id); throw Error('already finished'); }
  };
  const sdk = new AgentOSMobileSDK({ host: { bridge }, timeoutMs: 10 });
  const controller = new AbortController();
  await assert.rejects(sdk.opentool.call('wait', {}, { signal: controller.signal }), { code: 'timeout' });
  controller.abort();
  await assert.rejects(sdk.opentool.call('wait', {}, { signal: controller.signal }), { code: 'cancelled' });
  const second = new AbortController();
  const pending = sdk.opentool.call('wait', {}, { signal: second.signal });
  second.abort();
  await assert.rejects(pending, { code: 'cancelled' });
  assert.equal(sent.length, 2);
  assert.deepEqual(cancelled, sent);
  assert.throws(() => new AgentOSMobileSDK({ timeoutMs: 0 }), RangeError);
});

test('recent updates enforce UTF-16 length and preserve null for clearing', () => {
  const sent = [];
  const sdk = new AgentOSMobileSDK({ host: { setRecentStatus(text) { sent.push(text); return true; } } });
  const full = '📝'.repeat(64);
  assert.equal(sdk.recent.setStatus(full), true);
  assert.equal(sdk.recent.setStatus(full + 'a'), false);
  assert.equal(sdk.recent.setStatus(10), false);
  assert.equal(sdk.recent.setStatus(null), true);
  assert.deepEqual(sent, [full, null]);
});

test('page layout reflects host changes and is readable in the UMD build', () => {
  const document = { documentElement: { lang: 'en', dataset: { theme: 'dark' } } };
  const window = { innerWidth: 320, innerHeight: 700, getComputedStyle: () => ({
    getPropertyValue: key => ({ '--agentos-safe-top': '22px', '--agentos-capsule-x': '196px' })[key] ?? ''
  }) };
  const context = { window, document };
  runInNewContext(readFileSync(new URL('../dist/index.umd.js', import.meta.url), 'utf8'), context);
  const sdk = new context.AgentOSMobile.AgentOSMobileSDK();
  const layout = sdk.system.getLayout();
  assert.equal(layout.width, 320);
  assert.equal(layout.safeArea.top, 22);
  assert.equal(layout.capsule.x, 196);
  assert.equal(layout.theme, 'dark');
  document.documentElement.lang = 'zh-CN';
  assert.equal(sdk.system.getLanguage(), 'zh-CN');
});

test('both subpaths load through CommonJS and keep the runtimes isolated', () => {
  const require = createRequire(import.meta.url);
  assert.equal(typeof require('agentos-mobile-sdk-ts').AgentOSMobileSDK, 'function');
  assert.equal(typeof require('agentos-mobile-sdk-ts/quickjs').AgentOSMobileToolSDK, 'function');
  const code = file => readFileSync(new URL('../dist/' + file, import.meta.url), 'utf8');
  assert.doesNotMatch(code('index.js'), /__vitulHost|file\.save/);
  assert.doesNotMatch(code('quickjs.js'), /window\.|document\.|agentos\.web\.bridge|setTimeout/);
});
