'use client';

import { useState } from 'react';

import { agentLinkPath, agentLinkStrings } from './agent-link-model';
import { SECONDARY_BUTTON } from './table-styles';
import type { VersionsLocale } from './versions-messages';

/** Copies the shared link to this agent (#2570); when the clipboard refuses, shows the link instead. */
export function AgentLinkButton({
  workspaceSlug,
  agentId,
  locale,
}: Readonly<{ workspaceSlug: string; agentId: string; locale: VersionsLocale }>) {
  const strings = agentLinkStrings(locale);
  const [outcome, setOutcome] = useState<
    { kind: 'copied' } | { kind: 'failed'; link: string } | null
  >(null);
  async function copy(): Promise<void> {
    const link = `${window.location.origin}${agentLinkPath(workspaceSlug, agentId)}`;
    try {
      await navigator.clipboard.writeText(link);
      setOutcome({ kind: 'copied' });
    } catch {
      setOutcome({ kind: 'failed', link });
    }
  }
  return (
    <div lang={locale} className="flex flex-wrap items-center gap-2 px-4 pt-3 text-[13px] sm:px-8">
      <button
        type="button"
        className={SECONDARY_BUTTON}
        onClick={() => {
          void copy();
        }}
      >
        {strings.copy}
      </button>
      {outcome === null ? null : (
        <p role="status" className="text-muted">
          {outcome.kind === 'copied' ? strings.copied : strings.failed}
        </p>
      )}
      {outcome?.kind === 'failed' ? (
        <code className="rounded border border-border bg-surface-2 px-2 py-1 font-mono text-[12.5px] break-all select-all">
          {outcome.link}
        </code>
      ) : null}
    </div>
  );
}
