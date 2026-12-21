/**
 * `/` — the home chat screen (spec §19.5, §45).
 *
 * §45 is emphatic about what the first screen is: not an analytics dashboard, not a grid of agent
 * cards, "the first thing on the screen is a place to type". So this route renders the composer and
 * nothing above it. The screen itself is `components/composer/home-chat.tsx`; this file is the seam
 * between it and the control plane, and its whole job is to answer one question honestly — **what
 * can this workspace actually run a message as?**
 *
 * ## W1-UI-05 — the workspace resolution this file's own header used to say was impossible
 *
 * Every earlier revision of this file, and `docs/adr/W1-UI-04-the-home-route-renders-per-request.md`
 * after it, stated as settled fact that a Server Component "has no `Request`" and so cannot call
 * `AgentsRuntime.resolveWorkspace`. This task was asked to check that claim against the repository
 * rather than build around it, and it does not hold: `apps/web/server/auth/index.ts` reads the
 * session from `next/headers`'s `cookies()`, imported by exactly two files before this one —
 * `apps/web/server/auth/index.ts` itself and `apps/web/app/signin/actions.ts` — and this route's own
 * sibling, `apps/web/app/(shell)/layout.tsx`, has been calling `getSignInSession()` from an `async` Server
 * Component on every request the whole time this file has been saying it could not be done. Next's
 * App Router gives a Server Component read access to the incoming request's cookies for exactly this
 * reason; it withholds mutation (`cookies().set` outside a Server Action or Route Handler), not
 * reading. See `docs/adr/W1-UI-05-server-components-can-read-the-session.md` for the full record,
 * including why that claim survived two prior tasks unchecked.
 *
 * `AgentsRuntime.resolveWorkspace` still takes a `Request` — that part of the earlier reasoning was
 * correct, a Server Component is not handed one by Next — but a `Request` is a value, not a
 * privilege: `composerAgents` below builds one from the same cookie header `getSignInSession()` already
 * reads, and hands it to `resolveWorkspace` unchanged, so the workspace decision runs through the
 * *exact* session-verification-and-membership-lookup code path every `/api/**` route already uses
 * (`instrumentation.ts`'s `register()`), rather than a second, page-local reimplementation of it.
 *
 * ## What this file now actually decides
 *
 * `composerAgents()` asks the real question and answers with what it found, never with an assumed
 * default:
 *
 *   1. **No store is installed** — `applicationContext()?.agents` is absent outside a configured
 *      deployment (tests, or a real one with `register()` run). Answered before anything else,
 *      because every later question needs the runtime to ask it.
 *   2. **No session, or a session for an account this workspace does not recognise** —
 *      `resolveWorkspace`'s `unauthenticated` and `forbidden` cases, answered exactly as the agent
 *      API's own `withWorkspaceStore` (`server/agents/http.ts`) answers them, because it is the same
 *      function.
 *   3. **A resolved workspace with no agents yet** — the store answered and it is empty. Not
 *      collapsed into the same sentence as "nobody is signed in"; a workspace with a session and zero
 *      agents is a different, later state of the same story than one nobody could identify at all.
 *   4. **Agents.** The one case that offers something, and only because the first three were each
 *      checked and none of them fired.
 *
 * Every branch names the check that produced it (ADR-0015): there is no path here that offers an
 * agent because a check was skipped, and no path that says "no agents" without saying which fact made
 * that true.
 *
 * ## What this file still does not build
 *
 * `composerAgentFromRecord` below still answers `connectors: []`, so the connectors picker says in
 * words that the list is not shown. Files are listed (RF-502, #2089): `./composer-files.ts` lists
 * each agent's granted workspace files and folders, and the composer sends the picks as the run's
 * `fileScope`, which the run start re-checks against the grants. No pick keeps every grant.
 *
 * ## Recent
 *
 * `RunStore` (`server/runs/store.ts`) has `create`, `get`, `markRunning`, `finish`, two appends and
 * `openStream`. It has no way to list a workspace's runs, and a `runs` row carries neither a title
 * nor a cost — two of the four things a Recent row shows. There is no honest Recent list to build in
 * this wave, and an empty list renders no section at all.
 */
import { log } from '../../server/telemetry/logger';
import { cookies, headers } from 'next/headers';

import { initialsFrom } from '../../components/shell/identity';
import { HomeChat, type ComposerAgents } from '../../components/composer/home-chat';
import {
  linkedAgentFrom,
  pinnedAgentFrom,
  runnableLinkedAgent,
  resumedSessionFrom,
  type RecentSession,
} from '../../components/composer/model';
import { resumeStrings } from '../../components/composer/resume-messages';
import { composerStrings, type ComposerStrings } from '../../components/composer/composer-messages';
import type { HomeChatProps } from '../../components/composer/home-chat-types';
import { versionsLocaleOf, type VersionsLocale } from '../../components/agents/versions-messages';
import type { Speaker } from '@indx-workspace/react/run-model';
import type { AgentPermissions } from '../../contracts/agents';
import { getSignInSession } from '../../server/auth';
import type { WorkspaceResolution } from '../../server/agents/wiring';
import type { AgentRecord } from '../../server/agents/contract';
import type {
  ComposerAgent,
  ComposerModelConnection,
  ComposerRunTarget,
  PickerOption,
} from '../../components/composer/model';
import { registeredEngine } from '../../server/engines/registry';
import { providersReachableBy } from '../../server/engines/protocol';
import { engineForStoredPolicy } from '../../server/engines/session-engine';
import { applicationContext } from '../../server/application-context';
import { resumeTargetFor } from '../../server/sessions/resume';
import type { ChatHistory } from '../../server/sessions/history';
import { featureGate } from '../../server/features/console';
import {
  getRunApi,
  type RunTargetDescription,
  type RunTargetDescriptions,
} from '../../server/runs/environment';

import { composerFilesByAgent } from './composer-files';
import { switchedOffPanel } from './feature-gate';

// W1-UI-04: without this, Next prerenders this route once at BUILD TIME — before
// the application context is installed — and serves that one render to every request forever
// (measured: `x-nextjs-cache: HIT`, an identical `ETag` across requests, no matter what
// `applicationContext()?.agents` would answer if asked again). `composerAgents()` below reads
// process-global state that changes after a deployment starts (`register()` in
// `instrumentation.ts` installs the runtime once, at boot, in every real deployment), so a route
// that reads it must render per-request, not once at build time. See
// docs/adr/W1-UI-04-the-home-route-renders-per-request.md.
export const dynamic = 'force-dynamic';

/*
 * The reasons nothing can be sent (`ComposerStrings.noAgentStore` and the three after it) are said
 * in the composer's own status slot — where `ui/home.html` puts "Standard Sandbox · read-only" —
 * because that slot's job is to tell the user what this message would run on, and the true answer
 * is that nothing would. Each names the check that did not pass rather than describing the
 * workspace, which is the distinction between "we looked and found none" and "we never looked".
 */

/**
 * Build a `Request` carrying exactly this render's session cookie and nothing else.
 *
 * `AgentsRuntime.resolveWorkspace` reads only `request.headers.get('cookie')` (see
 * `instrumentation.ts`'s own implementation of it) — the method exists to be called from a route
 * handler, which has a real `Request`, but nothing in its contract requires *this* file's request
 * to have travelled the network. The URL is a fixed placeholder because nothing downstream reads
 * it; only the header matters, and it is the same header `getSignInSession()` (`server/auth/index.ts`)
 * already reads from the same `cookies()` call for the same render.
 */
async function requestCarryingThisSessionCookie(): Promise<Request> {
  const store = await cookies();
  return new Request('http://localhost/', { headers: { cookie: store.toString() } });
}

/**
 * §19.5.1 rule 2's narrowing, applied to an agent record. `files` are the agent's granted
 * workspace files and folders (RF-502, `./composer-files.ts`); `connectors` stay `[]`.
 */
function composerAgentFromRecord(
  agent: AgentRecord,
  targets: ComposerRunTargets,
  strings: ComposerStrings,
  files: readonly PickerOption[],
): ComposerAgent {
  const { runTarget, runTargetByProject } = targets;
  const model =
    runTarget.kind === 'runnable'
      ? runTarget.model
      : (agent.model ?? strings.workspaceDefaultModel);
  const sandbox = strings.sandbox(agent.permissions.writeFiles);
  const extra = permissionExtras(agent.permissions, strings);
  const engine = engineForStoredPolicy(agent.policy);
  return {
    id: agent.id,
    modelConnectionId: agent.modelConnectionId,
    name: agent.name,
    detail: extra === '' ? `${model} · ${sandbox}` : `${model} · ${sandbox} · ${extra}`,
    files,
    connectors: [],
    sandbox,
    runTarget,
    runTargetByProject,
    // Issue #393: the providers this agent's engine reaches through the gateway, so the model
    // picker offers only models it can drive. An engine this deployment does not register reaches
    // none, and the picker then offers nothing rather than a model that cannot run.
    drivableProviders: providersReachableBy(
      registeredEngine(engine)?.capabilities.wireProtocols ?? [],
    ),
  };
}

interface ComposerRunTargets {
  readonly runTarget: ComposerRunTarget;
  readonly runTargetByProject: Readonly<Record<string, ComposerRunTarget>>;
}

function composerRunTargetFrom(description: RunTargetDescription): ComposerRunTarget {
  return description.kind === 'runnable'
    ? {
        kind: 'runnable',
        source: description.source,
        connectionName: description.connectionName,
        model: description.model,
      }
    : { kind: 'unrunnable', code: description.code, reason: description.reason };
}

/**
 * What a run of each agent would use (issue #393), outside any project and in each project whose
 * default sits on its ladder, from the run API's description — stored configuration only, no
 * provider call. `unknown` when no run API is installed.
 */
async function composerRunTargets(
  workspaceId: string,
  agentId: string,
): Promise<ComposerRunTargets> {
  const describe = getRunApi()?.describeRunTarget;
  let description: RunTargetDescriptions | null = null;
  try {
    description = describe === undefined ? null : await describe(workspaceId, agentId);
  } catch (error) {
    // One agent whose configuration cannot be read is shown as `unknown` — the run itself still
    // decides — rather than failing the home page for every other agent (#403 follow-up).
    log.error(`[home] the run target of agent ${agentId} could not be described`, { error });
  }
  if (description === null) return { runTarget: { kind: 'unknown' }, runTargetByProject: {} };
  return {
    runTarget: composerRunTargetFrom(description.outsideProject),
    runTargetByProject: Object.fromEntries(
      [...description.byProject].map(([projectId, target]) => [
        projectId,
        composerRunTargetFrom(target),
      ]),
    ),
  };
}

/**
 * Whose last-used agent the browser may remember (PR #403 review): the workspace and the signed-in
 * user's id, read from the same principal the run routes authenticate. `null` when no run API is
 * installed or the principal is not this workspace's; the composer then remembers nothing.
 */
async function composerViewer(
  request: Request,
  workspaceId: string,
): Promise<{ readonly workspaceId: string; readonly userId: string } | null> {
  const principal = await getRunApi()?.authenticate(request);
  return principal === undefined ||
    principal === null ||
    principal.workspaceId !== workspaceId ||
    principal.userId === null
    ? null
    : { workspaceId, userId: principal.userId };
}

async function composerModelConnections(): Promise<readonly ComposerModelConnection[]> {
  const models = applicationContext()?.models;
  if (models?.kind !== 'serving') return [];
  const runtime = models.runtime;
  const request = await requestCarryingThisSessionCookie();
  const resolution = await runtime.resolveActor(request);
  if (resolution.kind !== 'workspace') return [];
  const connections = await runtime.models.forWorkspace(resolution.workspaceId).list();
  return connections.map(({ id, name, provider }) => ({ id, name, provider }));
}

/** The two permissions §17 Step 4 defines beyond file access, named only when the agent has them. */
function permissionExtras(permissions: AgentPermissions, strings: ComposerStrings): string {
  const extras: string[] = [];
  if (permissions.runCommands) extras.push(strings.canRunCommands);
  if (permissions.unrestrictedNetwork) extras.push(strings.unrestrictedNetwork);
  return extras.join(strings.listSeparator);
}

/**
 * What the composer may offer.
 *
 * Every branch is a decision about something that was checked, and the function ends in a total
 * rejection that names its reason. There is no path on which an agent is offered because a check was
 * skipped. See this file's own header for what changed here in W1-UI-05 and why.
 */
async function composerAgents(strings: ComposerStrings): Promise<ComposerAgents> {
  const runtime = applicationContext()?.agents ?? null;
  if (runtime === null) return { kind: 'no-agents', reason: strings.noAgentStore };

  const request = await requestCarryingThisSessionCookie();
  const resolution: WorkspaceResolution = await runtime.resolveWorkspace(request);

  switch (resolution.kind) {
    case 'unauthenticated':
      return { kind: 'no-agents', reason: strings.noSession };
    case 'forbidden':
      return { kind: 'no-agents', reason: strings.noMembership };
    case 'workspace': {
      const listed = await runtime.agents.forWorkspace(resolution.workspaceId).list();
      // The built-in Builder has its own chat under New Agent, so the picker does not offer it.
      const records = listed.filter((record) => record.builtin === undefined);
      const filesByAgent = await composerFilesByAgent(
        request.headers.get('cookie') ?? '',
        resolution.workspaceId,
        records,
        strings,
      );
      const mapped = await Promise.all(
        records.map(async (record) =>
          composerAgentFromRecord(
            record,
            await composerRunTargets(resolution.workspaceId, record.id),
            strings,
            filesByAgent.get(record.id) ?? [],
          ),
        ),
      );
      const first = mapped[0];
      // Checked positively — `first !== undefined` — rather than `mapped.length === 0`, so the
      // non-empty tuple `HomeChat` requires is built from a value TypeScript has actually narrowed,
      // not asserted past a length check a later edit could detach from the array it counted.
      if (first === undefined) return { kind: 'no-agents', reason: strings.noAgentsYet };
      const [setupAgentId, viewer] = await Promise.all([
        runtime.setupAgentId?.(resolution.workspaceId) ?? Promise.resolve(null),
        composerViewer(request, resolution.workspaceId),
      ]);
      return { kind: 'agents', agents: [first, ...mapped.slice(1)], setupAgentId, viewer };
    }
    default: {
      // Total: a fourth resolution kind is a compile error here, not a silent fall-through to an
      // offered agent nobody checked (ADR-0015), matching `withWorkspaceStore`'s own exhaustiveness
      // check in `server/agents/http.ts`.
      const unreachable: never = resolution;
      throw new Error(
        `composerAgents received a workspace resolution it does not handle: ${JSON.stringify(unreachable)}`,
      );
    }
  }
}

/**
 * Who is typing, for `HomeChat`'s `user` prop — the same session `composerAgents()` reads, turned
 * into the two-letter avatar `components/shell/identity.ts` already derives for the sidebar. `null`
 * means "no valid session", which is also what leaves the composer's **Send** button disabled
 * regardless of whether an agent could be offered.
 */
async function composerUser(): Promise<Speaker | null> {
  const session = await getSignInSession();
  if (session === null) return null;
  return { initials: initialsFrom(session.sub), name: session.sub };
}

/**
 * What the composer says about the earlier chat `/?session=<id>` asks to continue (UX-05 in #2086),
 * the agent it is locked to, and its earlier messages (step 2). `resumeTargetFor` decides whether
 * it may be continued and reads the messages from the SDK transcript.
 */
async function resumeFor(
  sessionId: string,
  agents: ComposerAgents,
  locale: VersionsLocale,
): Promise<{
  readonly resume: NonNullable<HomeChatProps['resume']>;
  readonly agentId: string | null;
}> {
  const strings = resumeStrings(locale);
  const offered = new Map(
    agents.kind === 'agents' ? agents.agents.map((agent) => [agent.id, agent.name] as const) : [],
  );
  const target = await resumeTargetFor(
    sessionId,
    await requestCarryingThisSessionCookie(),
    offered,
  );
  return target.kind === 'continue'
    ? {
        resume: {
          kind: 'continue',
          sessionId: target.sessionId,
          notice: strings.continuing(target.label, shown(target.history)),
          ...(shown(target.history)
            ? {
                history: {
                  heading: strings.historyHeading,
                  earlierNote:
                    target.history.earlierHidden === 0
                      ? null
                      : strings.earlierHidden(target.history.earlierHidden),
                  turns: target.history.turns,
                },
              }
            : {}),
        },
        agentId: target.agentId,
      }
    : { resume: { kind: 'refused', notice: strings.refused }, agentId: null };
}

/** Whether a continued chat has earlier messages to show (UX-05 step 2). */
function shown(history: ChatHistory | null): history is ChatHistory {
  return history !== null && history.turns.length > 0;
}

/** No source of Recent rows exists in this wave. See the module header. */
const RECENT: readonly RecentSession[] = [];

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{
    agent?: string | string[];
    version?: string | string[];
    session?: string | string[];
  }>;
}) {
  const off = await switchedOffPanel('chat');
  if (off !== null) return off;
  const locale = versionsLocaleOf((await headers()).get('accept-language'));
  const strings = composerStrings(locale);
  const [agents, user, modelConnections, pinned, files, resumed, linkedName] = await Promise.all([
    composerAgents(strings),
    composerUser(),
    composerModelConnections(),
    searchParams.then(pinnedAgentFrom),
    featureGate('files'),
    searchParams.then(resumedSessionFrom),
    searchParams.then(linkedAgentFrom),
  ]);
  const resume = resumed === null ? null : await resumeFor(resumed, agents, locale);
  if (resume !== null) {
    // Continuing a chat keeps its agent, and a version applies only to a new session.
    return (
      <HomeChat
        agents={agents}
        modelConnections={modelConnections}
        recent={RECENT}
        user={user}
        filesEnabled={files.enabled}
        locale={locale}
        resume={resume.resume}
        {...(resume.agentId === null
          ? {}
          : { agent: { id: resume.agentId, locked: true as const } })}
      />
    );
  }
  return (
    <HomeChat
      agents={agents}
      modelConnections={modelConnections}
      recent={RECENT}
      user={user}
      filesEnabled={files.enabled}
      locale={locale}
      {...(pinned === null
        ? {}
        : { agent: { id: pinned.agentId, locked: true as const }, version: pinned.version })}
      {...(linkedName === null ? {} : { linked: linkedFor(agents, linkedName, strings) })}
    />
  );
}

/**
 * What a shared link's `?agent=` opens the chat with (#2570): that agent, when this person can run
 * it here, otherwise a notice. The notice names no agent: it neither repeats the link's text nor
 * says whether such an agent exists.
 */
function linkedFor(
  agents: ComposerAgents,
  linkedName: string,
  strings: ReturnType<typeof composerStrings>,
): NonNullable<HomeChatProps['linked']> {
  const found = agents.kind === 'agents' ? runnableLinkedAgent(agents.agents, linkedName) : null;
  return found === null ? { notice: strings.linkedAgentUnavailable } : { agentId: found.id };
}
