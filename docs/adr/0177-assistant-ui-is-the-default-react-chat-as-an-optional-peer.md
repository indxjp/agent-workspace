# ADR-0177 — assistant-ui is the default React chat, as an optional peer of the kit

Status: accepted
Date: 2026-12-16
Decided by: the front-end integration review (issue #2571), answered on #2572's review on 2026-12-16: the default is the simplest path, one tag, with a way to take more control
Scope: `packages/react/src/assistant-chat.tsx` (new, the `./assistant-ui` export), `packages/react/src/assistant-ui-store.ts`, `packages/react/package.json` (`peerDependencies`, `peerDependenciesMeta`, `exports`)

## Context

The front-end integration review built one business app three ways on the same real agent: the
kit alone, assistant-ui, and A2UI. assistant-ui plugged into `useConversation()` in about 80 lines
and worked on the first try; A2UI is kept for edge cases (issue #2568). The team made assistant-ui
the default for chat and regular outputs.

#2572 shipped the "more control" half: `assistantUiStore(conversation)`, plain shapes that
assistant-ui's `useExternalStoreRuntime` takes, with no dependency of the kit on assistant-ui. The
review then asked for the simplest half too: a chat as simple as `<Chat/>`.

The dependency policy (§1) asks whether about 50 lines of our own code would do. A thread with
streaming state, a composer, auto-scroll and its accessibility is not 50 lines, and it is what
assistant-ui is for.

## Options

1. **Rebuild `<Chat/>` on assistant-ui.** Every page gets it, the hosted page and the widget
   included. assistant-ui becomes a hard dependency of every kit user and of the hosted page, and
   `<Chat/>`'s replaceable `components` (#623) would change shape.
2. **A second component, `<AssistantChat/>`, on its own export, with assistant-ui as an optional
   peer.** One tag, the same options as `useConversation()`. Only that export imports
   assistant-ui.
3. **Documentation only.** Customers copy the example built on `assistantUiStore`.

## Decision

Option 2.

- `@indx-workspace/react/assistant-ui` exports `<AssistantChat/>`. It takes `<Chat/>`'s options
  and draws everything around the thread as `<Chat/>` does: the frame, theme and language, the
  header and agent switcher, greeting and suggested prompts, each run's tool steps and feedback,
  the run status and the failure notice. assistant-ui draws the message list and the composer;
  its markup keeps `<Chat/>`'s (the frame is the root, the transcript an `<ol>`), so the kit's
  stylesheet applies unchanged.
- `@assistant-ui/react` is an optional `peerDependency` (`^0.15.38`), the pattern of ADR-0139:
  only that export imports it, so a page on `<Chat/>` or `useConversation()` does not install it.
- More control: `assistantUiStore(conversation)` from the main export, with assistant-ui's
  primitives.
- `<Chat/>` is unchanged; the hosted page and the widget keep it.

## Consequences

- A customer's React page gets the default chat with one install and one tag.
- The composer sends text only; a surface's `attachments` part is drawn by `<Chat/>` alone.
- assistant-ui's API is followed by a test pinned to a version (`assistant-ui-store.test.tsx`,
  `assistant-chat.test.tsx`); a breaking assistant-ui release fails it before a kit release.
- The kit's tests are server renders. Typing and sending in a browser is covered by the example
  app's journey (#2569).

## Related decisions

- [ADR-0139](0139-engines-and-cloud-sdks-are-optional-peers-of-the-local-runtime.md): optional peers.
- [ADR-0141](0141-assistant-prose-renders-as-markdown-without-raw-html.md): assistant prose is Markdown.
- [ADR-0108](0108-the-frontend-is-a-four-rung-ladder-and-a-configuration-agent-edits-it.md): the frontend ladder.
