# AgentOS Mobile TypeScript SDK

[English](README.md) · [页面示例](example/page.ts) · [工具示例](example/tool.ts)

`agentos-mobile-sdk-ts` 用于开发 AgentOS Mobile 小程序，沿用 `agentos-sdk-ts` 的模块化调用方式。
接口范围由 Mobile 宿主决定。SDK 没有运行时依赖。

## 安装

```sh
npm install agentos-mobile-sdk-ts
```

使用 [ModelKit 应用模型接口](#应用模型)需要 SDK 0.2.0 或更高版本。

使用 [Vitul](https://github.com/agentos-org/vitul) 开发跨端小程序时，从 `@litevar/vitul-mp`
导入公共 API 即可，AgentOS 适配器会调用本 SDK。直接接入 Mobile 时，按运行环境选择入口。

| 运行环境 | 导入路径 | 客户端 |
| --- | --- | --- |
| WebView 页面 | `agentos-mobile-sdk-ts` | `new AgentOSMobileSDK()` |
| QuickJS 工具 | `agentos-mobile-sdk-ts/quickjs` | `new AgentOSMobileToolSDK()` |

## 页面

```ts
import { AgentOSMobileSDK } from 'agentos-mobile-sdk-ts';

const sdk = new AgentOSMobileSDK();
const { count } = await sdk.opentool.call<{ count: number }>('add', { text: '买牛奶' });
sdk.recent.setStatus(String(count));
```

- `sdk.opentool.isAvailable()` 检查桥接接口是否存在。具体调用由宿主鉴权。
- `sdk.opentool.call<T>(method, params, { signal })` 返回对象，参数默认为 `{}`。
  通过 `window.agentos.bridge` 或兼容别名 `window.agentosMobile.bridge` 发送
  `agentos.web.bridge` 1.0 请求。此方法使用非流式 `POST /opentool/call`，校验桥接层与
  JSON-RPC 2.0 的两层响应 ID。失败时不会回退到 HTTP。
- `sdk.system.getLanguage()` 读取当前语言。窗口或宿主布局变化后，重新调用
  `sdk.system.getLayout()` 获取主题、视口尺寸、安全区和胶囊位置，单位为 CSS 像素。
- `sdk.recent.setStatus(text)` 同步返回是否已提交更新。最多接受 128 个 UTF-16 代码单元，
  传 `null` 可清除状态。无卡片、宿主不支持或文本无效时返回 `false`。请避免显示敏感内容。

客户端默认等待 32 秒，可用 `new AgentOSMobileSDK({ timeoutMs: 10000 })` 缩短等待时间。
宿主有独立超时。超时或 `AbortSignal` 触发后，客户端会尝试取消对应请求。
通过 `AgentOSMobileError.code` 区分 `bridge_unavailable`、`invalid_response`、`timeout`、
`cancelled` 和 JSON-RPC 数字错误码等。测试时可向构造函数传入
`{ host: { bridge: { request, cancel } } }`。

## QuickJS 工具

将工具单独打包为 ES2020 IIFE。用 `defineTool` 注册一个异步处理函数，
接收 `{ method, params, snapshot }` 并返回 JSON 对象。下例需要声明 `storage` 权限。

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

| 异步模块 | 方法 | 宿主要求 |
| --- | --- | --- |
| `sdk.storage` | `get<T>(key)`、`set(key, value)`、`remove(key)` | 声明 `storage`，保存 JSON 值。键不存在时返回 `null`。 |
| `sdk.fs` | `readText(path)`、`writeText(path, text)`、`remove(path)` | 声明 `fs.app`，使用应用私有目录下的相对路径。 |
| `sdk.file` | `pick()`、`readText(handle)`、`writeText(handle, text)`、`save(name, text)` | 声明 `file.user-selected`。在前台操作，使用宿主返回的句柄。取消选择或另存时返回 `null`。 |
| `sdk.http` | `request(url, { method, body })` | 声明 `network` 和允许的 HTTPS 域名。支持 GET、POST，返回 `{ status, body }`。 |
| `sdk.recent` | `setStatus(text)` | 工具获得授权后可更新当前应用的「最近打开」卡片。不可用时返回 `false`。 |

工具通过宿主注入的 `__vitulHost` 交换 JSON。宿主逐次检查会话和权限。
测试时可注入 `{ request: async (method, jsonArgs) => jsonReply }`。
`defineTool` 会将异常转换为宿主约定的 `{ error: code }`。

## 应用模型

在小程序中声明 `modelkit` 权限，配置 QuickJS 的 `opentool.entry`。
每次打开小程序时，从[前台页面](example/chat-page.ts)或前台工具注册。首次注册由 Mobile 弹窗确认。
已安装应用选择「始终允许」后可记住授权。收起应用后仍能对话，关闭应用会移除模型。
用户可以在「设置 → 第三方模型 → 应用模型」撤销授权。

```ts
import { AgentOSMobileSDK } from 'agentos-mobile-sdk-ts';

const sdk = new AgentOSMobileSDK();
const { id } = await sdk.modelkit.registerAppModel({
  request: { name: 'demo-chat', task: 'chat', modelEndpoints: ['/v1/responses'] }
});
```

- 仅支持 `task: 'chat'`。注册时 `modelEndpoints` 为非空路径数组，支持
  `/v1/chat/completions`、`/v1/responses` 和 `/v1/messages`。多个路径优先使用
  Chat Completions，其余情况使用第一项。更新时省略该字段会保留原值。
- 使用 `sdk.modelkit.listAppModels()` 查看本应用的模型。在同一模块上调用
  `updateAppModel({ modelId: id, request: { alias: '新名称' } })`、
  `toggleAppModel({ modelId: id })` 或 `unregisterAppModel({ modelId: id })`。
- 模型 API Key 由应用后端保管。注册和更新拒绝 `apiKey`、`baseUrl`、`headers` 等参数。

在 [QuickJS 入口](example/chat-tool.ts)顶层安装一次回调。第三个参数是实际选用的路径，
请求体可直接发给应用后端。下面的后端返回 UTF-8 纯文本流，需声明 `network` 权限，
并把示例域名替换为 `network.allowedDomains` 中的域名。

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

`sdk.http.stream` 仅在对话回调内可用，按需读取文本块。若后端使用 SSE，请先拼接并解析事件，
再将协议对应的 JSON 对象传给 `stream.write`。非流式回调可直接返回文本或该协议的完整响应对象。

## 从源码构建

构建和测试 SDK 时，请使用 Node.js 22.x（至少 22.18）或 24 及以上版本，
在 SDK 目录执行以下 npm 命令。

```sh
npm ci
npm run verify
npm pack
```

在同级测试项目中，可用 `npm install ../agentos-mobile-sdk-ts/agentos-mobile-sdk-ts-0.2.0.tgz`
安装本地包。
两个入口都提供 ESM、CommonJS 和 TypeScript 声明。纯 HTML 页面可随应用打包
`dist/index.umd.js`，加载后用 `new AgentOSMobile.AgentOSMobileSDK()` 创建客户端。

## 许可证

[MIT](LICENSE) © 2026 Litevar
