---
changelog: react
section: Fixed
---

- The kit's chat (`useConversation`, `<Chat/>`, `<AssistantChat/>`) no longer labels a run that
  paused for an approval as Completed (#2581). The run keeps its "Awaiting approval" status, and the
  visitor reads why it stopped: this chat cannot give the approval. The sentence is the new
  `approvalUnavailable` in `surfaceStrings(locale)`, in English and Japanese; an app that builds its
  own strings object adds it.
