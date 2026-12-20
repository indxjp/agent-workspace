/**
 * The conversation as an assistant-ui external store (issue #2566): a page that draws its chat with
 * assistant-ui passes `assistantUiStore(conversation)` to assistant-ui's `useExternalStoreRuntime`.
 *
 * The connection, streaming and reconnect stay `useConversation()`'s; assistant-ui only draws the
 * thread and the composer. The kit does not depend on assistant-ui: the shapes below are the subset
 * of its `ExternalStoreAdapter` the kit fills, and `assistant-ui-store.test.tsx` checks them against
 * assistant-ui's own types and runtime.
 */
import type { Message } from './run-model.js';
import { messageParagraphs } from './surface-chat-model.js';
import type { Conversation } from './use-conversation.js';

/** One message as assistant-ui's `ThreadMessageLike` takes it: the visible text, as Markdown. */
export interface AssistantUiMessage {
  /** The kit's message id, so assistant-ui keeps each message's place while a run streams. */
  readonly id: string;
  /** `user` for the person's message, `assistant` for the agent's. */
  readonly role: 'user' | 'assistant';
  /** The message's paragraphs joined by a blank line; the agent's are Markdown. */
  readonly content: string;
}

/** What assistant-ui hands back when the person sends: the composer's parts. */
export interface AssistantUiNewMessage {
  /** Only the `text` parts are sent. */
  readonly content: readonly { readonly type: string; readonly text?: string }[];
}

/** The `ExternalStoreAdapter` fields the kit fills; pass it to `useExternalStoreRuntime`. */
export interface AssistantUiStore {
  /** The conversation's messages, unchanged; assistant-ui converts each with `convertMessage`. */
  readonly messages: readonly Message[];
  /** True while a message is on its way, so assistant-ui shows its running state. */
  readonly isRunning: boolean;
  /** True while the conversation restores or once its turn limit ended it. */
  readonly isDisabled: boolean;
  /** `assistantUiMessage`. */
  readonly convertMessage: (message: Message) => AssistantUiMessage;
  /** Sends the composer's text with `conversation.send`. */
  readonly onNew: (message: AssistantUiNewMessage) => Promise<void>;
}

/** The conversation as assistant-ui's external store. Call it on every render, like the hook. */
export function assistantUiStore(conversation: Conversation): AssistantUiStore {
  return {
    messages: conversation.messages,
    isRunning: conversation.status === 'sending',
    isDisabled: conversation.status === 'restoring' || conversation.status === 'ended',
    convertMessage: assistantUiMessage,
    onNew: (message) => {
      // Only the text is sent: attachments go through `conversation.send`'s files, which
      // assistant-ui's composer does not hand over.
      const text = message.content
        .map((part) => (part.type === 'text' ? (part.text ?? '') : ''))
        .join('')
        .trim();
      conversation.send(text);
      return Promise.resolve();
    },
  };
}

/** The message's visible text; the agent's tool activity is left to the kit's `<ToolTrace/>`. */
export function assistantUiMessage(message: Message): AssistantUiMessage {
  return {
    id: message.id,
    role: message.kind === 'user' ? 'user' : 'assistant',
    content: messageParagraphs(message).join('\n\n'),
  };
}
