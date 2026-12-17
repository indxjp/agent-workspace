# Yield report

The front-end kit's reference page (#2569): an agent makes a monthly yield report, stops to ask how
to read one plant's sheet, and reports figures that name where they came from. It shows every part
of `@indx-workspace/react` an agent app repeats, on one page, with assistant-ui drawing the chat.

All data is synthetic: four plants' October readings in `skills/plant-readings/SKILL.md`.

## Run it

```sh
npm install && npm run dev     # aw dev, with your ANTHROPIC_API_KEY set
```

Sign in, open **Chat** and send "Make the October yield report". The agent reads the readings, the
step bar stops at "Check the units", and the decision card asks how to read Plant D's input
column. Pick an option: it is sent as your message, the agent carries on, and the report's figures
appear with their source tags.

## What comes from the kit, and what is app code

| On the page                         | From                                                              |
| ----------------------------------- | ----------------------------------------------------------------- |
| Connection, streaming, reconnect    | the kit: `useConversation()`                                      |
| The message list and the composer   | assistant-ui, fed by the kit's `assistantUiStore()`               |
| The agent's Markdown                | the kit: `AssistantProse`                                         |
| Step bar, plan, decision card, tags | the kit: `StepBar`, `PlanChecklist`, `DecisionCard`, `SourceTag`  |
| Their words in English and Japanese | the kit: `surfaceStrings(locale)`                                 |
| The job block and its parser        | app code: `app/chat/job.ts`                                       |
| The page layout                     | app code: `app/chat/chat-panel.tsx`, `app/chat/yield-report.css`  |
| What the agent does, and its data   | app code: `agents/assistant.ts`, `skills/plant-readings/SKILL.md` |

The kit's parts only draw. The app decides where their content comes from: here the agent ends
each answer with a fenced `job` block of JSON (its steps, the step it is at, its plan, a question
with options, and figures with sources), and `app/chat/job.ts` reads it. An answer without a valid
block still shows as prose; the parts just stay empty.

## Why the agent reads a skill, not the app's records

The chat is a surface chat. A surface run acts as the agent's owner, not as the person chatting,
so an agent with the app's tools would read every record with the owner's access. The reporter
reads the synthetic skill instead, and `tests/agent-on-data.test.ts` fails if the app gains
records or the agent gains tools. An agent that works on a person's own records belongs in the app
kit's `AgentPanel`, which runs as that person.

## Not shown yet

- **Approval before a write.** The kit's conversation cannot stop for an approval yet; see the
  follow-up issue #2581.
- **Charts.** The kit has no chart part; the figures are a plain list.

## Files

```text
app/chat/chat-panel.tsx         the page: assistant-ui thread and the kit's parts beside it
app/chat/job.ts                 reads the agent's job block
app/chat/yield-report.css       the page layout
agents/assistant.ts             the reporter: its four steps and the job block it ends with
skills/plant-readings/SKILL.md  the synthetic readings
surfaces/main.ts                the reporter's hosted chat: its greeting and suggested prompt
evals/assistant.yaml            the cases `aw eval` runs against the reporter
e2e/yield-report.e2e.mjs        the browser journey the apps lane runs, in English and Japanese
e2e/model-script.json           the scripted model's two answers for that journey
tests/                          the job block's tests, and the test that keeps the data synthetic
```

The rest is the portal template as `npm create @indx-workspace` writes it (`commands.sh`).
`skills/refund-policy/` is the template's example skill; the reporter does not use it.
