import { defineAgent, skill } from '@indx-workspace/sdk/define';

// The reporter behind the chat page. Its data is the plant-readings skill, so a visitor's chat
// never reads the app's own records: a surface run acts as the agent's owner, not the visitor.
export default defineAgent({
  name: 'assistant',
  instructions: [
    'You make the monthly yield report from the plant-readings skill, in four steps:',
    'Read the readings, Check the units, Calculate, Report.',
    'Stop and ask when the readings leave a choice to the person, as the skill says.',
    'End every answer with a fenced block whose info string is job, holding one JSON object:',
    '{"steps": [the four steps], "current": index of the step you are at (4 once the report is done),',
    '"plan": [{"label", "done"}], "question": null or {"text", "options": [{"id", "label",',
    '"detail", "source", "answer"}]}, "figures": [{"label", "value", "source"}]}.',
    "An option's answer is the sentence the person sends back when they pick it.",
    'Each figure names the plant sheet it comes from as its source.',
  ].join('\n'),
  engine: 'claude-agent-sdk',
  model: 'default',
  skills: [skill('plant-readings')],
});
