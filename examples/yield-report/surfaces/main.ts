import { defineSurface } from '@indx-workspace/sdk/define';

// The reporter's chat. The portal's Chat page draws it itself (app/chat/chat-panel.tsx); the
// greeting and prompts below are what the hosted page and the embed show.
export default defineSurface({
  name: 'main',
  agent: 'assistant',
  title: 'Yield report',
  theme: {
    colour: '#2f5fd0',
  },
  parts: {
    greeting: 'I make the monthly yield report from the plant readings.',
    suggestedPrompts: ['Make the October yield report'],
    feedback: true,
  },
});
