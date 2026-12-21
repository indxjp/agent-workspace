---
changelog: react
section: Added
---

- `<AssistantChat />` from `@indx-workspace/react/assistant-ui` (ADR-0177): the surface chat in one
  tag, with its message list and composer drawn by assistant-ui. It takes `<Chat />`'s options and
  shows the same frame, header, tool steps, feedback and failures. `@assistant-ui/react` is an
  optional peer: install it to use this export; pages on `<Chat />` do not need it.
