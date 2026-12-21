/**
 * The shared link to one agent (#2570): it opens that agent's workspace for whoever is a member of
 * it, signing them in first when needed, and starts the home chat with the agent. Opening it never
 * switches a session by itself: `GET /api/auth/workspace?workspace=` offers one Open button that
 * posts the switch. It grants nothing; a person who is not a member is told so.
 */
import type { VersionsLocale } from './versions-messages';

/** The path of the link, on the console's own origin. */
export function agentLinkPath(workspaceSlug: string, agentId: string): string {
  const next = `/?${new URLSearchParams({ agent: agentId }).toString()}`;
  return `/api/auth/workspace?${new URLSearchParams({ workspace: workspaceSlug, next }).toString()}`;
}

export interface AgentLinkStrings {
  readonly copy: string;
  readonly copied: string;
  readonly failed: string;
}

const STRINGS: Readonly<Record<VersionsLocale, AgentLinkStrings>> = {
  en: {
    copy: 'Copy link to this agent',
    copied: 'Link copied. It opens this agent for members of this workspace.',
    failed: 'The link could not be copied. Copy it from the address shown instead.',
  },
  ja: {
    copy: 'このエージェントへのリンクをコピー',
    copied: 'リンクをコピーしました。このワークスペースのメンバーがこのエージェントを開けます。',
    failed: 'リンクをコピーできませんでした。表示されたアドレスからコピーしてください。',
  },
};

export function agentLinkStrings(locale: VersionsLocale): AgentLinkStrings {
  return STRINGS[locale];
}
