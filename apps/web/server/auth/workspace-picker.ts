import type { UserMembershipSummary } from '../rbac/directory';

function escapeHtml(value: string): string {
  return value
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;');
}

/** `?error=…&next=…` for a redirect back to the picker; `next` is already a safe path or `null`. */
export function pickerQuery(error: string | null, destination: string | null): string {
  const query = new URLSearchParams({
    ...(error === null ? {} : { error }),
    ...(destination === null ? {} : { next: destination }),
  }).toString();
  return query === '' ? '' : `?${query}`;
}

export function selectionPageHtml(
  email: string,
  memberships: readonly UserMembershipSummary[],
  error: string | null,
  destination: string | null,
): string {
  const nextField =
    destination === null
      ? ''
      : `\n      <input type="hidden" name="next" value="${escapeHtml(destination)}" />`;
  const message =
    error === 'workspace_not_available'
      ? '<p role="alert">That is not one of your current workspaces. Choose one from the list below.</p>'
      : '';
  const rows = memberships
    .map(
      (membership) => `<form action="/api/auth/workspace" method="post">
      <input type="hidden" name="workspace" value="${escapeHtml(membership.workspaceSlug)}" />${nextField}
      <button type="submit">${escapeHtml(membership.workspaceName)} — ${escapeHtml(membership.role)}</button>
    </form>`,
    )
    .join('\n');
  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>Choose a workspace</title></head>
  <body>
    <h1>Choose a workspace</h1>
    <p>Signed in as ${escapeHtml(email)}.</p>
    ${message}
    ${rows}
  </body>
</html>`;
}

/**
 * The page a shared workspace link (#2570) shows a signed-in member who is in another workspace:
 * one form that posts the switch, because a link (a GET) must never switch a session on its own,
 * or a link on any other site could. `destination` is already a safe path or `null`.
 */
export function openWorkspacePageHtml(
  email: string,
  workspaceSlug: string,
  workspaceName: string,
  destination: string | null,
): string {
  const nextField =
    destination === null
      ? ''
      : `\n      <input type="hidden" name="next" value="${escapeHtml(destination)}" />`;
  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>Open ${escapeHtml(workspaceName)}</title></head>
  <body>
    <h1>Open ${escapeHtml(workspaceName)}</h1>
    <p>Signed in as ${escapeHtml(email)}. This link opens another of your workspaces.</p>
    <form action="/api/auth/workspace" method="post">
      <input type="hidden" name="workspace" value="${escapeHtml(workspaceSlug)}" />${nextField}
      <button type="submit">Open ${escapeHtml(workspaceName)}</button>
    </form>
    <p><a href="/">Stay in your current workspace</a></p>
  </body>
</html>`;
}

/** The most characters a link's `?workspace=` may hold: a slug or a workspace id. */
export const LINK_WORKSPACE_MAX = 100;
