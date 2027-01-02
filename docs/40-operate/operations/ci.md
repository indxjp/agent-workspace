# CI: the Nx task graph and its remote cache

Decisions: [ADR-0053](../../adr/0053-ci-runs-on-nx-and-blacksmith-never-on-a-self-hosted-runner.md)
(Nx; runners per its 2026-10-23 amendment), [ADR-0110](../../adr/0110-nx-cloud-is-replaced-by-a-self-hosted-oidc-gated-remote-cache.md)
(Nx Cloud → self-hosted cache). Operator steps: the operator runbook (maintainers' copy).

## What runs where

Trigger tiers (ADR-0053, Amendments 2026-10-19, 2026-10-24, second, and 2026-11-19c; owner decision
D2, plan A): a pull request runs the static checks and the typecheck, lint and tests its diff
reaches; the merge queue runs the same set on the merged commit and nothing more, mostly replayed
from the remote cache its pull request wrote; the heavy tier (the Docker and end-to-end jobs,
coverage, the release checks, `formal` and the `image-scan` trivy gate) runs nightly on `main` and as
the release gate, which `publish-packages.yml` and `images.yml` call with
`full: true` before they publish; a push to `main` runs no Nx job, because the merge queue already
built and cached that commit (ADR-0053, Amendment 2026-12-20b). A failed nightly
opens or updates an issue (`nightly-alarm.yml`). The label `ci:full` on a pull request runs the heavy
tier early, from the next push after it is added. A body edit re-runs the fast checks only, even on a
`ci:full` pull request. One coverage suite runs below the heavy tier: the use cases'
(`pnpm test:coverage:use-cases`, 100% per file) runs on the pull request and in the queue whenever
the diff reaches the use cases' tests, with the check that `use-cases/SCOREBOARD.md` claims no
coverage its summary does not show; the `plan` job decides it (`scripts/ci/ci-plan.mjs`,
`COVERAGE_SUITES`), and `CI success` requires the `coverage` job wherever the plan names it.

The workflows beside `ci.yml` start only where their work is (ADR-0053, Amendment 2026-11-19e).
`quality.yml` (the Helm render) runs when `infra/helm/**` changes, `internal-checks.yml` when the
wave plans or their checker change, and `journey-live.yml` on a pull request only when the diff
touches a path one of its two scope steps reads (`scripts/check-workflows` holds its path filter to
those patterns). The Isolation `kind` and `kind-deploy` lanes no longer run on a pull request: the
push to `main` that merges a change under `isolation.yml`'s paths runs them, as do the weekly
schedule and a dispatch, and a red Isolation run on `main` opens or updates the issue "Isolation on
main failed" (`nightly-alarm.yml`); a pull request still runs the docker lane. `security.yml`'s
`pnpm audit` runs nightly and on a dispatch, not on a pull request, whose lockfile change
the strict osv-scanner step of `fast-checks` gates, nor on the push that merges it (ADR-0053,
Amendment 2026-12-20b); its GHAS notice prints on the nightly only. `OSS export · dry run` and `CI success`, the
two required checks, keep running on every pull request, queue group and push: `scripts/check-workflows`
refuses a `paths`, `paths-ignore` or `branches-ignore` filter on a workflow that produces one.
Dependabot opens its grouped updates once a week (Monday 06:00 JST) and never rebases them on its
own. Every Monday `ci-budget.yml` holds the last seven days of CI to the budget in
`docs/40-operate/operations/ci-budget.md` (`node scripts/ci/metrics/report.mjs --days 7 --check`) and opens or
updates the issue "CI over budget" when a ceiling is exceeded. The two tooling evaluations of the
programme are `docs/40-operate/operations/ts7-typecheck-evaluation.md` (typecheck already runs on
TypeScript 7 and lint on TypeScript 6; no switch) and `docs/40-operate/operations/oxlint-evaluation.md`
(no oxlint adoption).

The light jobs every pull request and queue group waits on run on GitHub's hosted `ubuntu-latest`:
`fast checks`, the two `cancel-on-*` jobs and `CI success` in `ci.yml`, and every job of
`quality.yml`, `security.yml`, `internal-checks.yml`, `ci-nx-cache.yml`, `nightly-alarm.yml` and `ci-budget.yml`.
They only check, call an API or summarise, and on the pool they waited 5-18 minutes for a slot that a
hosted runner gives in seconds (ADR-0053, Amendment 2026-11-05). `build` and `build-embedded` run on
`blacksmith-8vcpu-ubuntu-2404`. The other Linux jobs run on the organisation's self-hosted MS-A2
pool, `[self-hosted, ms-a2]`: eight runners on one host (`ito-MS-A2`, `ito-MS-A2-2` … `-8`), so up
to eight jobs run at once and share its Docker daemon and its apt lock. Every Chromium install
therefore goes through `scripts/ci/playwright-install.sh install|install-deps`: when Playwright's
apt step fails because another job holds the apt/dpkg lock, it waits and tries again (up to 8
attempts, at most about 7 minutes); any other failure is returned at once. The Windows jobs (`blacksmith-4vcpu-windows-2025`) and the macOS install
lane (`blacksmith-6vcpu-macos-latest`) stay on Blacksmith, and so do the few long Linux jobs that held
a pool slot longest per Blacksmith dollar or need a Docker daemon of their own: the inner-loop
`typecheck and lint · Nx task graph` (ADR-0053, Amendments 2026-10-25 and 2026-11-10), `formal`,
`journey-e2e`, `docs-claims`, `tool-sandbox-e2e` and `browser` (`blacksmith-8vcpu-ubuntu-2404`), `OSS export ·
dry run` and the Lean cache lookup on main, `formal-cache-lookup` (`blacksmith-2vcpu-ubuntu-2404`; Amendment 2026-11-10) and the isolation `kind` and `kind-deploy` lanes
(`blacksmith-4vcpu-ubuntu-2404`) (ADR-0053, second Amendment 2026-10-23). The four `tests · <shard>`
jobs (`heavy-checks`) run on the organisation's runner group `heavy-ci` with the labels
`[self-hosted, docker]`: the MS-A2 runners and the GX10's CI runners (arm64) that have Docker, and
GitHub hands each shard to whichever is idle (ADR-0053, Amendment 2026-11-08). In `ci.yml`, `quality.yml`,
`security.yml`, `internal-checks.yml` and `ci-nx-cache.yml`, `scripts/check-workflows.mjs` refuses any
label but `[self-hosted, ms-a2]`, except the Blacksmith label of the `ci.yml` jobs above (`OFFLOADED_JOBS`; ADR-0053, Amendments 2026-10-23, 2026-10-25 and 2026-11-05), the `heavy-ci` group on `heavy-checks` (`HEAVY_CI_JOBS`, Amendment 2026-11-08) and plain `ubuntu-latest` on the light jobs (`HOSTED_JOBS`, which may use nothing else). The same files run in the public export, so each of those `runs-on` is an expression on
`github.repository_owner` that falls back to `ubuntu-latest` (or `windows-latest`) outside INDXDev,
and every job of the workflows that spend money (the live, cloud and deployment lanes, the Nx cache
gate and the nightly alarm) starts with `if: github.repository_owner == 'INDXDev'`; the export gate
refuses any other runner in the public tree (ADR-0053, Amendment 2026-10-26). Because the host is shared and
kept, a job publishes its PostgreSQL service and emulators on random host ports, names its containers
per runner (`$RUNNER_NAME`) and removes them when it ends. The two Compose E2Es
(`generated-project-e2e`, `tool-sandbox-e2e`) and the apps lane's platform boot (`apps-e2e`) publish
on ports `scripts/ci/free-ports.mjs` picks, not 3000 (the host's Actions cache server holds it), and the coverage floors cap Vitest at 8 workers and give each test 30 s; the steps that delete preinstalled SDKs,
prune Docker or add swap are skipped on it. In `ci.yml`, the `build` job runs `nx run-many -t build`
once for every workspace but `@indx-workspace/embedded` and uploads the outputs as the
`workspace-build` artifact. (On MS-A2 it also copied the archive into the host's handoff directory,
`$AW_CI_HANDOFF_DIR`; since it runs on Blacksmith that step does nothing and the jobs download the
artifact.) Beside it, `build-embedded` runs embedded's webpack build, uploads
`embedded-build` and runs embedded's tests. The jobs that
need built packages restore them (`.github/actions/workspace-build`) instead of building; only
`release-checks`, `generated-project-e2e`, `journey-e2e` and `docs-claims` wait for embedded. `release-images` (the runtime, gateway and egress-proxy image
checks) needs neither build and starts at once:
`typecheck-lint`
(typecheck and lint one after the other on one runner, ADR-0053, Amendment 2026-11-10), `heavy-checks` (four test shards, one Vitest task per
project), `release-checks`, `formal`, `generated-project-e2e`, `journey-e2e` (then
`tests/journey/run.mjs`, the slice-1 developer-journey exit test), `docs-claims` and
`tool-sandbox-e2e`. Their Nx targets run with `--excludeTaskDependencies`, so nothing is rebuilt.
`fast-checks` runs only static gates and needs no other job. Within it (ADR-0053, Amendment
2026-11-19d) `pnpm docs:check` starts in the background as soon as the install is done and runs beside
the other gates; the step "Generated SDK reference and llms.txt are current" waits for it, prints its
log and fails with its exit status. The gitleaks and osv-scanner release files come from
`actions/cache` (keyed by version and SHA-256, and checked against that SHA-256 after every restore),
and `pnpm format:check` runs with Prettier's content cache, restored from the one the last push to
`main` saved: an unchanged file that passed before is not formatted again, and a new Prettier version
or `.prettierrc.json` invalidates every entry. Beside `docs:check`, `pnpm policy:check` compares the
route and screen inventories, the RF-001 register, the catalog fakes and the duplicate vocabulary
with the tracked tree, and `pnpm test-inputs:check` proves that every `tests/` Nx project's `test`
inputs cover what its tests read (ADR-0053, Amendment 2026-11-19f). The jobs that build Docker images free
room first (`.github/actions/free-disk`): about 30 GB of unused SDKs are deleted in the background
while the job installs. Docker Hub limits anonymous pulls per address and CI's runners share
addresses, so every job that pulls a Docker Hub image or resolves its digest runs
`.github/actions/docker-hub-mirror` right after checkout: the CLI looks Docker Hub digests up at
Google's public mirror `mirror.gcr.io` (`AW_DOCKER_HUB_MIRROR`, still pinning the docker.io
repository; a pull from Docker Hub verifies the digest), and a GitHub-hosted runner's Docker daemon
pulls through it, so there CI trusts `mirror.gcr.io` for Docker Hub content. A self-hosted daemon is
shared, so the action leaves it alone; its mirror is configured on the host. Service containers start
before any step, so their images name `mirror.gcr.io` directly (`pnpm workflows:check` enforces both).
The jobs that need embedded run after `build` only, beside `build-embedded`, and
`.github/actions/workspace-build` waits for its artifact; `generated-project-e2e` and
`tool-sandbox-e2e` (which needs no build job at all) build their Docker images before that wait.
`journey-e2e` runs the journey and the first-hour stopwatch as two matrix legs, and `docs-claims`
runs its pages on one runner, leaving the pages whose only block is quickstart.mdx's install block to
the first-hour leg, which runs that block on the same container. A pull request runs typecheck, lint and
tests for `nx affected` against its merge base with `main`; a push to `main` runs the whole graph.
Affected is task-based (no `affected.legacy` in `nx.json`): a change selects only the tasks whose
inputs it reaches. Builds read the `production` named input (a project's files minus its root
Markdown, `docs/`, tests, test-support files, snapshots and Vitest configs), typecheck and lint read
`code` (everything but Markdown and `docs/`), and every task reads its dependencies as
`^production`. So a test-only change runs that project's typecheck, lint and test and nothing
downstream. The root `tests/` tree is several Nx projects (`tests/projects.mjs`: `tests`,
`tests-docs`, `tests-tooling`, `tests-next` and the rest of `tests/<dir>`), each with the inputs
its files read, so a docs-only change runs only the tests that read that document, often none
(ADR-0053, Amendment 2026-11-19f). The root project keeps `scripts/` and the typecheck and lint of
`tests/` and `scripts/`.
`node --test scripts/ci/nx-affected.test.mjs` (a fast-checks step) holds these selections; when it
fails after an input change, decide whether the new selection is right before updating it.
A red `fast-checks` cancels the rest of the run on a pull request and in the merge queue only; on a
push to `main` (which runs no Nx job), the nightly, a dispatch and the release gate nothing is
cancelled and `CI success` still fails.

The fast path (ADR-0053, Amendment 2026-11-19b). A `plan` job on a GitHub-hosted runner runs first
and decides, from those same selections, which of `build`, `build-embedded`, `typecheck-lint` and
`heavy-checks` the run needs (`scripts/ci/ci-plan.mjs`: one `nx affected --explain`, which runs no
task, after a root-only `pnpm install --filter .`). A job none of whose tasks the diff reaches is
skipped: `typecheck-lint` when no typecheck or lint task is reached (a docs-only change),
`build-embedded` when none of embedded's tasks is, `build` when nothing but embedded is, and each
test shard that has no affected project (the plan makes the `heavy-checks`
matrix, `TEST_SHARDS` in that script). A push to `main` builds neither; the nightly, a dispatch,
a `ci:full` pull request and the release gate run everything. `CI success` accepts the skip of those
four jobs only where the plan's output for that job is `false`; `scripts/ci/ci-success.test.mjs`
runs its gate script against fixed `needs` contexts in fast-checks. To see why a job ran or was
skipped, read the plan job's log: it prints its outputs.

`ci-success` is the one check branch protection requires. It needs `fast-checks`, `plan`, `build`,
`build-embedded`, `typecheck-lint`, `heavy-checks`, `release-checks`, `release-images`, `formal`, `image-scan`, `generated-project-e2e`, `journey-e2e` and `tool-sandbox-e2e` (#847: a
code tool pushed, run in its tool sandbox and promoted on the Compose stack). A skipped job fails
`ci-success` (outside the tier skips and the plan's skips above), so a required job never has a
job-level `if:` of its own; it filters paths inside a step and ends green when the diff does not
reach it. The developer journey moved from its own workflow
(`journey-e2e.yml`) into `ci.yml` (#514), so a red journey run blocks merges. It takes on
`ci.yml`'s triggers and concurrency. An `edited` pull request event (a title or body change, which
the PR-body gates need) runs only the fast checks in a concurrency group of its own, so it never
cancels the code run; `scripts/check-workflows.mjs` enforces that split. A `main` commit that a quick follow-up merge supersedes may record no
`journey-timings`; read the measurement from the latest `main` run whose journey reached its report
(the upload warns rather than fails when the file is missing), or re-measure any ref with
`workflow_dispatch`.

`journey-live.yml` (#609) runs the same journey against the real Anthropic API
(`node tests/journey/run.mjs --live`) weekly and on `workflow_dispatch`. It is not a required
check and not a `ci-success` need, so a model outage never blocks a merge. It needs the repository
secret `ANTHROPIC_API_KEY` and fails at its first step, naming the secret, when it is missing. Its
`journey-live-timings` artifact holds the same record as `journey-timings`, with `model: "live"`
and each widget answer's first-token latency under `firstTokenSeconds`.

`model-providers-live.yml` checks prompt caching against the real Anthropic API, weekly and on
`workflow_dispatch` (`node tests/providers-live/prompt-caching.live.mjs`). It sends three small
requests through the gateway's own `anthropic` provider: one that writes a ~6,000-token cache, then
one plain and one streamed request that must read it. It fails when a request does not, or when the
gateway's usage record differs from the API's. It is not a required check. It needs the same
`ANTHROPIC_API_KEY` secret, and its `anthropic-prompt-caching` artifact holds the usage counts only.

**Nx OSS stays; Nx Cloud is gone.** The task graph, `nx affected`, hashing, the inputs and outputs
declared in `nx.json` and each `package.json`'s `nx` block, and the local cache are all Nx OSS.
`nx.json` has no `nxCloudId` and sets `"neverConnectToCloud": true`; no workflow holds an Nx Cloud
token. There are no Nx Agents: every task runs on the job's own runner.

## Local cache and remote cache

- **Local cache** — inside one job, Nx replays a task whose hash it has already computed. This is
  why `heavy-checks`' test step does not rebuild what its build step just built. It is always on
  and needs nothing.
- **Remote cache** — between jobs and between runs. The five Nx jobs of one run build the same
  packages side by side, and a pull request rebuilds what `main` already built. The remote cache
  lets each of them download a finished task's outputs and terminal log instead. It is an
  **optimisation only**: with it off, CI is slower and exactly as correct.

The remote cache is this repository's own server (`infra/nx-cache`), on Cloud Run with GCS
storage. It implements Nx's self-hosted cache API: Nx calls `GET`/`PUT /v1/cache/{hash}` when a job
has `NX_SELF_HOSTED_REMOTE_CACHE_SERVER` and `NX_SELF_HOSTED_REMOTE_CACHE_ACCESS_TOKEN` set. Only
`.github/actions/nx-remote-cache` sets them. `scripts/ci/check-nx-cache-config.mjs` fails a
workflow that sets them any other way.

## Who may read and who may write

Owner decisions D1 and D1b, ADR-0110 Amendment 2026-11-19:

| Run                                        | Role               | Why                                                     |
| ------------------------------------------ | ------------------ | ------------------------------------------------------- |
| push or nightly on `main`                  | `write`            | the merged code                                         |
| merge-queue group of `main`                | `write`            | D1: what `main` is about to become                      |
| pull request into `main` (same repository) | `write`            | D1b: so its queue group replays instead of rebuilding   |
| pull request from a fork                   | none (local cache) | GitHub issues no OIDC token to a fork's run (see below) |
| `workflow_dispatch`, any other ref         | `read`             | not one of the above                                    |

No role can replace an entry: the first writer of a hash wins and every later `PUT` gets `409`.

**How it is enforced.** There is no write secret anywhere in GitHub. Each Nx job has
`permissions: id-token: write`. The action asks GitHub for the job's OIDC token
(audience `aw-nx-cache`) and posts it to the server's `POST /v1/token`. The server checks GitHub's
signature, then reads the signed claims: `repository` must be `<owner>/<repo>` and
`repository_id` must be `<repository-id>`. It returns a 3-hour token whose role it chose itself:
`write` for `event_name` `push` or `schedule` with `ref=refs/heads/main`, for `merge_group` with
`ref=refs/heads/gh-readonly-queue/main/*`, and for `pull_request` with `ref=refs/pull/<n>/merge` and
`base_ref=main`; otherwise `read`. Each event must carry the ref shape GitHub gives it, so a branch
named `gh-readonly-queue/...` pushed by hand is not a queue group. A dispatch that edits `ci.yml` to
ask for `write` still gets `read`.

**Forks.** No OIDC claim names a pull request's head repository: `repository` is the repository the
run executes in, and a fork's run executes in this one. Forks are kept out because GitHub gives a
fork's run no OIDC token: here forks cannot run workflows at all and "Send write tokens to workflows
from fork pull requests" is off (`gh api repos/{owner}/{repo}/actions/permissions/fork-pr-workflows-private-repos`,
read 2026-11-19). Both settings must stay off. The workflow-side checks below refuse a planned write
for a fork as well.

Belt and braces on the workflow side:

- The workflow computes the plan **once**, as `env.NX_REMOTE_CACHE_KIND` (`write|read|off`); its
  pull_request clause requires `github.event.pull_request.head.repo.full_name == github.repository`.
- Each Nx job has an "Assert fork pull_request runs cannot select remote-cache write" step, and the
  action refuses the same itself.
- The action fails the job if the server grants **more** than planned. A grant of less is used,
  with a warning (for example while the server still runs the main-only policy).
- `scripts/ci/check-nx-cache-config.mjs` (rule `fork-read-only`) fails a plan or an action that
  drops the fork condition.

## The threat this defends against: cache poisoning

A cache entry is "the outputs of the task whose inputs hash to H". Suppose someone could write an
entry under a hash that `main` will later compute, for example by building a modified tool or test
in a pull request. Every later `main` run would then replay their bytes as if `main` had built them.
That is the CREEP class of attack (CVE-2025-36852) against the deprecated `@nx/*-cache` bucket
packages, where every CI job holds one read/write bucket credential. Here:

- Only the runs in the table above write. A same-repository pull request is one of them (D1b): it
  can write entries for its own task hashes, which its queue group and then `main` replay. That is
  the residual CREEP risk the Owner accepted; ADR-0110, Amendment 2026-11-19, lists what limits it
  (the diff, the per-run audit log, no published package built from the cache, 30-day expiry, the
  kill switch and a purge).
- **Keys are immutable.** The server creates an object only if none exists (GCS
  `ifGenerationMatch=0`, atomic). A second `PUT` of the same hash returns `409`, and the first
  writer's bytes are kept. Concurrent writers: exactly one `200`.
- The service account has `storage.objectCreator` + `storage.objectViewer` only. It cannot
  overwrite or delete, even through a server bug.
- Outputs never include `.env*`: the guard rejects such an `outputs` glob.

## Kill switch

Repository variables (Settings → Secrets and variables → Actions → Variables):

- `INDX_NX_REMOTE_CACHE_ENABLED` — `true` enables the cache. Anything else, or unset, means
  local cache only.
- `NX_SELF_HOSTED_REMOTE_CACHE_SERVER` — the service URL. Empty also means local cache only.

Both take effect on the next job. Nothing else changes when the cache is off.

## Outage behaviour

Nx 23's HTTP cache client treats **any** transport error or 5xx from the cache server as fatal. It
prints `Failed to send request: … /v1/cache/<hash>` or `Misconfigured remote cache endpoint …` and
exits 1 even when every task passed. This was measured on this repository: unreachable server, raw
`nx` exits 1. So:

- The action checks `GET /v1/health` first and skips the cache if it fails. It also skips when no
  OIDC token is available, or when the token exchange fails. In every case it warns and continues.
- Every task-running `nx` call goes through `scripts/ci/nx.sh <nx args>`. If `nx` failed **and** its
  output carries one of those two signatures, the wrapper does three things:
  - warns;
  - clears the cache variables for the rest of the job (through `$GITHUB_ENV`);
  - runs the same command once more on the local cache, where finished tasks replay instantly.
- A genuine task failure never matches those signatures, so its exit code is returned unchanged.
  Measured: GET 503, PUT 500 and an unreachable server all end green through the wrapper, and a
  real TypeScript error still fails.
- The server itself is honest: storage errors are real `5xx`, and no partial record is ever left.

A `403` on `PUT` (a read token) is **not** an error to Nx: it ignores it and exits 0. That is the
normal path for a dispatch or a fork. Nx still attempts the `PUT` for every miss. A `409` (the hash
is already stored) is not an error either.

## Hosting and sizes

Cloud Run caps an HTTP/1 request at 32 MiB. Measured with the real Nx client on a full build:

- artifacts are p50 0.06 MiB, p95 0.39 MiB, and max 22.13 MiB (`apps/web/.next`, minus
  `.next/cache`);
- a full build stores 23.35 MiB in total.

The service is deployed with `--use-http2` and serves h2c (`NX_CACHE_HTTP2=1`), so there is no size
limit as the app grows. The bucket deletes objects after 30 days. The server streams in both
directions, so memory stays flat at any artifact size; its test suite proves this at 256 MiB.

## Credentials and rotation

- **CI** holds no long-lived cache credential: minted tokens last 3 hours.
- **Secret Manager** (project `<project>`) holds `aw-nx-cache-signing-key`, which signs the
  minted tokens, and `aw-nx-cache-read-tokens`, a static read token for a consumer that cannot use
  OIDC. Neither is in GitHub.
- **Rotate** by adding a secret version and redeploying (`infra/nx-cache/deploy-gcp.sh`). The steps
  are in the RUNBOOK, section D.
- **Separate instance.** This repository's instance shares nothing with `indx-app`'s
  `indx-nx-cache`: not the bucket, the service account, the signing key or the audience. Tokens of
  one are worthless at the other.

## Debugging hits and misses

- Each Nx job logs a notice from the connect step. `connected as 'read' (event=pull_request …)`
  means the cache is on. `off`, or a warning saying why it is local-only, means it is off.
- `--output-style=static` prints one line per task with `[remote cache]`, `[local cache]` or
  nothing (a miss). The summary line `Nx read the output from the cache instead of running the
command for N out of M tasks` counts both kinds of hit.
- **Why a miss?**
  - A task's hash covers its declared inputs plus `sharedGlobals`: root `package.json`, the
    lockfile, `tsconfig.json`, `nx.json`, and `node --version`.
  - Test hashes also cover `TEST_DATABASE_URL` and `TEST_S3_ENDPOINT`.
  - Changing any of these misses everything downstream. A pull request that touches the lockfile
    or `nx.json` is a full cold graph.
  - Compare two runs' hashes with
    `pnpm nx show project <name> --json` / `NX_VERBOSE_LOGGING=true`.
- **A hit that breaks a later task** means a declared output is incomplete. A replay restores the
  declared `outputs` and nothing else, so any file the build writes and a later task reads must be
  listed. Example: `apps/web/next-env.d.ts`, which `next build` writes and type-aware lint needs
  (ADR-0110, "Incident after the switch").
- **Server side**: Cloud Logging, service `aw-nx-cache`. Every request is one JSON line with
  `method`, `route`, `hash`, `role`, `principal` (`oidc:<repo>@<ref>#<run>` or
  `static:<digest8>`, never a token), `status`, `bytes` and `durationMs`.
- **Locally** you are on the local cache only, and that is the intended setup. To try the remote
  path, run the server with `NX_CACHE_STORAGE=fs` (infra/nx-cache/README.md). Give each attempt a
  fresh `NX_CACHE_DIRECTORY` **and** `NX_WORKSPACE_DATA_DIRECTORY`: Nx 23 keeps its cache index in
  workspace-data, and reusing it produces "local" hits that prove nothing.

## Merge queue settings: proposal (not applied)

The queue is ruleset 25291483's `merge_queue` rule. Read on 2026-11-19 with
`gh api repos/{owner}/{repo}/rulesets/25291483`: `grouping_strategy: ALLGREEN`,
`max_entries_to_build: 3`, `max_entries_to_merge: 5`, `min_entries_to_merge: 1`,
`min_entries_to_merge_wait_minutes: 0`, `check_response_timeout_minutes: 90`, `merge_method: SQUASH`.
Required checks: `CI success` and `OSS export · dry run`, non-strict.

What changed underneath it: a group now runs only what a pull request runs (no `formal`, no trivy)
and replays the cache its pull request wrote. Over the last 30 groups before this change the wall
was 647 s mean (p50 about 569 s), and the three that ran trivy took 670-1173 s. The new group time is
not measured yet: it needs the server redeploy (ADR-0110, Amendment 2026-11-19) and real groups.

Proposed, in this order, each only after the measurement it names (an owner action; this
repository does not change the ruleset):

1. **Keep `ALLGREEN`, `min_entries_to_merge: 1` and a 0-minute wait.** Waiting to batch adds latency
   to every merge for a saving the cache now gives anyway; `HEADGREEN` would merge a pull request
   whose own group failed if a later group passed, which `CI success` per entry is there to prevent.
2. **`max_entries_to_build` 3 → 5** once a week of groups shows a p50 wall under 5 minutes. More
   groups built in parallel cost little when each mostly replays, and a burst of queued pull requests
   (dependabot, a merge train) drains in one round instead of two. The cost of a failure grows with
   it: every group behind a failed one is rebuilt.
3. **`check_response_timeout_minutes` 90 → 30** at the same time. A healthy group then reports in
   minutes; 30 leaves room for a cold-cache group (the 1173 s group above took under 20 minutes) and
   frees a stuck queue an hour sooner.
4. **`max_entries_to_merge` stays 5.** It already merges a passing run of up to five entries at once.

To apply a step, the owner edits the rule in the ruleset (Settings → Rules → Rulesets, or
`gh api -X PUT repos/{owner}/{repo}/rulesets/25291483 --input <full ruleset JSON>` with only these
fields changed); to roll back, PUT the JSON read before the change. ADR-0149 records the rule.

## Remote cache rollout (owner actions)

The server's new write policy is in `infra/nx-cache` but is deployed by hand. Order matters: the
action fails any job the server grants more than its workflow planned, so the workflows must plan
`write` before the server grants it.

1. Merge the change that carries ADR-0110's Amendment 2026-11-19. Until step 3, queue groups and
   same-repository pull requests log "expected 'write', server granted 'read'" and stay green.
2. Check that forks still cannot run workflows and get no write tokens:
   `gh api repos/{owner}/{repo}/actions/permissions/fork-pr-workflows-private-repos` must show
   `run_workflows_from_fork_pull_requests: false` and `send_write_tokens_to_workflows: false`.
3. Redeploy: `PROJECT=<project> OIDC_REPOSITORY=<owner>/<repo> OIDC_REPOSITORY_ID=<repository-id>
REGION=us-central1 infra/nx-cache/deploy-gcp.sh`.
4. Verify: run `ci-nx-cache.yml` on a same-repository pull request (its live trust check must report
   a `write` grant, `PUT 200`, a duplicate `409` and a byte-exact read), and check that a queue
   group's Nx jobs log `connected as 'write' (event=merge_group …)`.

Rollback: `WRITE_REFS=refs/heads/main WRITE_EVENTS=push,schedule infra/nx-cache/deploy-gcp.sh`;
nothing fails (the workflows' `write` plan degrades to `read` with a warning). Purge the bucket if
an entry written in between is suspect.

## Why there are no Nx Agents

Nx Agents (Nx Cloud managed compute, `nx-cloud start-ci-run --distribute-on`) were never used here.
They would bring back per-CIPE billing for work the existing runners already do in parallel: the
gate jobs run side by side, and `heavy-checks` runs all ten Vitest projects at once on 16 cores. The
guard rejects `start-ci-run`, `--distribute-on` and `NX_CLOUD_DISTRIBUTED_EXECUTION`. If the
critical path grows, the order of remedies is:

1. `--parallel` and runner size;
2. splitting a job;
3. only then, distribution — on runners this repository already pays for.
