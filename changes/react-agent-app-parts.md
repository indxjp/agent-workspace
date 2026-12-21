---
changelog: react
section: Added
---

- `StepBar`, `PlanChecklist`, `DecisionCard` and `SourceTag` (#2567): the parts every agent app
  repeats around its chat. They show where the job is, what the agent will do, the question it
  stops on (one click sends the answer back), and where a number came from. Each one only draws:
  the app passes the data, `surfaceStrings(locale)` has their words in English and Japanese, and
  the theme and `classNames` restyle them.
