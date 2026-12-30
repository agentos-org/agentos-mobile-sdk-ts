# AgentOS Mobile SDK for TypeScript

[简体中文](README-zh_CN.md) · [Page example](example/page.ts) · [Tool example](example/tool.ts)

Use `agentos-mobile-sdk-ts` to write mini programs for AgentOS Mobile. Its
module-based API follows `agentos-sdk-ts` conventions. Mobile supplies the
WebView bridge, the QuickJS runtime and permissions. The SDK has no runtime
dependencies.

## Installation

```sh
npm install agentos-mobile-sdk-ts
```

The [ModelKit APIs](#app-chat-models) require SDK version 0.2.0 or later.

If your project uses [Vitul](https://github.com/agentos-org/vitul), import
the shared API from `@litevar/vitul-mp`. Its AgentOS adapter uses this SDK.
For a Mobile-specific integration, use the entry point for your runtime.

| Runtime | Import | Client |
| --- | --- | --- |
| WebView page | `agentos-mobile-sdk-ts` | `new AgentOSMobileSDK()` |
| QuickJS tool | `agentos-mobile-sdk-ts/quickjs` | `new AgentOSMobileToolSDK()` |

## Page

```ts
import { AgentOSMobileSDK } from 'agentos-mobile-sdk-ts';

const sdk = new AgentOSMobileSDK();
const { count } = await sdk.opentool.call<{ count: number }>('add', { text: 'Buy milk' });
sdk.recent.setStatus(String(count));
```

- `sdk.opentool.isAvailable()` checks for a bridge. Permissions are checked by the host.
- `sdk.opentool.call<T>(method, params, { signal })` returns an object. Parameters
  default to `{}`. The client sends non-streaming JSON-RPC 2.0 requests to
  `POST /opentool/call` over `agentos.web.bridge` 1.0 and checks both response IDs.
  The transport uses `window.agentos.bridge` or the `window.agentosMobile` alias.
  It never retries over HTTP.
- `sdk.system.getLanguage()` reads the current locale. Call
  `sdk.system.getLayout()` after a resize or host layout change to read the
  theme, viewport size, safe area and capsule rectangle in CSS pixels.
- `sdk.recent.setStatus(text)` returns a boolean synchronously. Use plain text
  up to 128 UTF-16 code units or `null` to clear the label. A missing card,
  unsupported host or invalid text returns `false`. Keep private data out of the label.

Use `new AgentOSMobileSDK({ timeoutMs: 10000 })` to shorten the default 32-second
client deadline. The host has its own deadline. An aborted signal or elapsed
deadline triggers best-effort cancellation. Catch `AgentOSMobileError` and
inspect `error.code`, for example `bridge_unavailable`, `invalid_response`,
`timeout`, `cancelled`, or a numeric JSON-RPC code. Tests can inject
`{ host: { bridge: { request, cancel } } }` into the constructor.

## QuickJS tool

Bundle the tool separately as an ES2020 IIFE. Register one asynchronous handler
with `defineTool`. The host calls it with `{ method, params, snapshot }`.
Return a JSON object. The following example requires `storage` permission.

```ts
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
```

| Asynchronous module | Methods | Host requirements |
| --- | --- | --- |
| `sdk.storage` | `get<T>(key)`, `set(key, value)`, `remove(key)` | `storage` for JSON values. Missing keys return `null`. |
| `sdk.fs` | `readText(path)`, `writeText(path, text)`, `remove(path)` | `fs.app` for app-private relative paths. |
| `sdk.file` | `pick()`, `readText(handle)`, `writeText(handle, text)`, `save(name, text)` | `file.user-selected` and a visible picker. Use the opaque handle returned by `pick`. Cancelling a pick or save returns `null`. |
| `sdk.http` | `request(url, { method, body })` | `network` and an allowed HTTPS domain. GET or POST. Returns `{ status, body }`. |
| `sdk.recent` | `setStatus(text)` | Updates this app's card while the tool is authorized. Resolves to `false` if unavailable. |

The tool uses the host's `__vitulHost` JSON transport. An injected
`{ request: async (method, jsonArgs) => jsonReply }` can simulate it in tests.
The host validates the session and permissions on each call. `defineTool`
converts errors to the host's `{ error: code }` result.

## App chat models

Declare the `modelkit` permission and a QuickJS `opentool.entry`. Register each time
the app opens from the [foreground page](example/chat-page.ts) or a foreground tool.
Mobile asks for permission the first time. Installed apps can retain authorization.
Minimizing keeps models available. Closing removes them. Users can revoke access
under Settings → Third-party models → App models.

```ts
import { AgentOSMobileSDK } from 'agentos-mobile-sdk-ts';

const sdk = new AgentOSMobileSDK();
const { id } = await sdk.modelkit.registerAppModel({
  request: { name: 'demo-chat', task: 'chat', modelEndpoints: ['/v1/responses'] }
});
```

- Only `task: 'chat'` is supported. Registration requires a non-empty `modelEndpoints` array.
  Use `/v1/chat/completions`, `/v1/responses` or `/v1/messages`. Mobile prefers Chat
  Completions when present, otherwise the first path. Omitting this field in a partial
  update preserves the current paths.
- Call `sdk.modelkit.listAppModels()` to see this app's models. The same module exposes
  `updateAppModel({ modelId: id, request: { alias: 'New name' } })`,
  `toggleAppModel({ modelId: id })` and `unregisterAppModel({ modelId: id })`.
- Keep provider credentials on the app's backend. Registration and updates reject
  `apiKey`, `baseUrl`, `headers` and other connection settings.

Install the callback once at module scope in the [QuickJS entry](example/chat-tool.ts).
The third argument identifies the selected path. The request body is ready to forward.
This example expects plain UTF-8 text from the app backend. Declare `network` and
replace the example domain with a host in `network.allowedDomains`.

```ts
import { AgentOSMobileToolSDK } from 'agentos-mobile-sdk-ts/quickjs';

const sdk = new AgentOSMobileToolSDK();
sdk.modelkit.onChatCompletion(async (request, stream, endpoint) => {
  const response = await sdk.http.stream('https://chat.example.org' + endpoint, {
    method: 'POST', body: JSON.stringify(request)
  });
  if (response.status !== 200) throw new Error('chat_failed');
  for await (const text of response.body) await stream.write(text);
  await stream.end();
});
```

`sdk.http.stream` pulls text chunks on demand inside chat callbacks only. For SSE, assemble
and parse events before passing each native JSON object to `stream.write`. A non-streaming
handler can return a string or the endpoint's complete response object.

## Build from source

Use Node.js 22.x (22.18 or later) or Node.js 24+ with npm to build and test the SDK.
Run these commands in the SDK checkout.

```sh
npm ci
npm run verify
npm pack
```

Install that tarball in a test project with
`npm install ../agentos-mobile-sdk-ts/agentos-mobile-sdk-ts-0.2.0.tgz`.
Both entries include ESM, CommonJS and TypeScript declarations. A bundled
WebView script can load the local `dist/index.umd.js` and construct
`new AgentOSMobile.AgentOSMobileSDK()`.

## License

[MIT](LICENSE) © 2026 Litevar
