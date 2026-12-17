// The apps benchmark's declaration for examples/yield-report (tests/apps/benchmark.ts reads it). It
// imports nothing, so the app reaches nothing outside itself; tests/apps/registry.ts checks it. It
// is the front-end kit's reference page (#2569), not one of the four reference apps the
// programme's criterion counts (reference: false).
export default {
  id: 'yield-report',
  order: 6,
  title: 'Yield report',
  reference: false,
  // The job block's parser (app/chat/job.ts) is most of it: the glue an app writes until agents
  // have a standard way to send steps and questions.
  budget: 385,
  // The generated files this app made its own code; Handwritten counts each in full.
  takenOver: [
    'README.md',
    'agents/assistant.ts',
    'app/chat/chat-panel.tsx',
    'evals/assistant.yaml',
    'package.json',
    'surfaces/main.ts',
  ],
  cells: {
    journeys: {
      verdict: 'ok',
      evidence: 'lane',
      file: 'examples/yield-report/e2e/yield-report.e2e.mjs',
      ref: 'J1: a person asks for the report, answers the decision card and gets the sourced figures',
      note: "in en and ja, a person sends a message in the assistant-ui thread, sees the kit's step bar and plan stop on the agent's question, clicks an option on the decision card, and gets the report's figures with source tags",
    },
    agentOnData: {
      verdict: 'gap',
      evidence: 'contract',
      file: 'examples/yield-report/tests/agent-on-data.test.ts',
      ref: 'the app keeps no data of its own, and the reporter has no tools on it',
      note: "a surface chat's run acts as the agent's owner, not the visitor, so the reporter reads a synthetic skill instead of the app's records; the test keeps that true",
    },
    selfHost: {
      verdict: 'ok',
      evidence: 'lane',
      file: 'tests/apps/lane.mjs',
      ref: 'self-host',
      note: 'aw deploy renders the app into Compose and Helm with its image and app_yield_report, npm run image builds that image, and the platform boots it healthy on its own database role',
    },
  },
} as const;
