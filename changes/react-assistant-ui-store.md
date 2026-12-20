---
changelog: react
section: Added
---

- `assistantUiStore(conversation)` hands a `useConversation()` conversation to assistant-ui's
  external store runtime (`useExternalStoreRuntime`), so assistant-ui draws the thread and composer
  while the connection, streaming and reconnect stay the kit's. The kit does not depend on
  assistant-ui; install `@assistant-ui/react` yourself. `assistantUiMessage(message)` is the
  conversion it uses: each message's visible text, the agent's as Markdown.
