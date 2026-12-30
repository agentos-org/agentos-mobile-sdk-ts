# Changelog

## 0.2.0

- Add `sdk.modelkit` on the page and in foreground QuickJS tools for app-owned chat models.
  The page bridge now accepts ModelKit requests alongside the OpenTool envelope.
- Support Chat Completions, Responses and Messages via `modelEndpoints`.
  Registration and updates reject provider credentials and connection settings.
- Add QuickJS `sdk.modelkit.onChatCompletion` and `sdk.http.stream` for app-routed inference.

## 0.1.0

- Add the WebView client for non-streaming OpenTool calls, cancellation, layout, language and recent card status.
- Add the QuickJS client for storage, private files, user-selected files, HTTPS requests and recent status updates.
- Ship separate ESM and CommonJS entries with TypeScript declarations and a browser UMD build.
