/**
 * #370 (docs/adr/0086): one list of platform images, shared by the generator and the image release
 * workflow.
 *
 * `packages/cli/src/release-images.json` names what the generator pins. `infra/release/images.mjs`
 * turns it into the build plan, adding one runtime image per engine (ADR-0073), and
 * `infra/release/build-and-push.sh` and `.github/workflows/images.yml` read that plan instead of
 * naming an image themselves. This suite holds the three to one another.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { isSlsaProvenance } from '../../infra/release/check-provenance.mjs';
import { imageRevision } from '../../infra/release/image-revision.mjs';
import { readReleaseImages, releasePlan } from '../../infra/release/images.mjs';
import {
  ATTEMPTS,
  bearerChallenge,
  fetchWithRetry,
  githubOwnerExists,
  probeImage,
  RegistryUnreachable,
  smokeDecision,
} from '../../infra/release/smoke-create.mjs';
import { engineImages } from '../../scripts/engine-images.mjs';
import { releaseImages } from '../../scripts/release/check.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');
const shell = process.platform === 'win32' ? 'C:\\Program Files\\Git\\bin\\sh.exe' : 'sh';
const temporary: string[] = [];

afterEach(() => {
  for (const directory of temporary.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe('the platform image list (#370)', () => {
  const { images } = readReleaseImages();
  const plan = releasePlan();
  const names = plan.map((image) => image.name);

  it('builds every image the generator pins', () => {
    for (const [field, name] of Object.entries(images)) {
      expect(names, `${field}=${name}`).toContain(name);
    }
  });

  it('is the generator images (the egress proxy and the tool host among them) and one runtime image per engine, and nothing else', () => {
    expect(names).toEqual([
      images['web'],
      images['gateway'],
      images['runner'],
      images['egressProxy'],
      images['toolHost'],
      ...engineImages().map((engine) => engine.image),
    ]);
    expect(names).toEqual(releaseImages(ROOT));
  });

  it('pins the egress proxy under the name its Dockerfile target builds', () => {
    expect(images['egressProxy']).toBe('egress-proxy');
    expect(plan.find((image) => image.name === images['egressProxy'])).toMatchObject({
      dockerfile: 'egress-proxy.Dockerfile',
      target: 'egress-proxy',
    });
  });

  it('pins the tool host under the name its Dockerfile target builds', () => {
    expect(images['toolHost']).toBe('tool-host');
    expect(plan.find((image) => image.name === images['toolHost'])).toMatchObject({
      dockerfile: 'tool-host.Dockerfile',
      target: 'tool-host',
    });
  });

  it('selects an explicit Dockerfile target for every image', () => {
    for (const image of plan) {
      const dockerfile = read(image.dockerfile);
      expect(dockerfile, image.name).toMatch(new RegExp(`^FROM \\S+ AS ${image.target}$`, 'mu'));
      expect(image.engine === null, image.name).toBe(!image.name.startsWith('runtime-'));
    }
  });

  it('refuses a generator image that nothing builds', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'aw-release-images-'));
    temporary.push(root);
    mkdirSync(path.join(root, 'packages/cli/src'), { recursive: true });
    writeFileSync(
      path.join(root, 'packages/cli/src/release-images.json'),
      JSON.stringify({
        registry: 'ghcr.io/example',
        version: '1.0.0',
        images: {
          web: 'web',
          gateway: 'gateway',
          runner: 'runner',
          runtime: 'runtime-nothing',
          egressProxy: 'egress-proxy',
          toolHost: 'tool-host',
        },
      }),
    );
    expect(() => releasePlan(root)).toThrow(/RELEASE_IMAGE_UNBUILT: .*runtime-nothing/u);
  });

  it.each([
    [{ registry: 'ghcr.io/example', version: '1.0.0', images: null }, /must name a registry/u],
    [{ registry: 'ghcr.io/example', version: '1.0.0', images: ['web'] }, /must name a registry/u],
    [{ registry: 'ghcr.io/example', version: 'latest', images: {} }, /not a semantic version/u],
    [{ registry: 'ghcr.io/example', version: '1.0', images: {} }, /not a semantic version/u],
  ])('refuses the release document %j', (document, message) => {
    const root = mkdtempSync(path.join(tmpdir(), 'aw-release-images-'));
    temporary.push(root);
    mkdirSync(path.join(root, 'packages/cli/src'), { recursive: true });
    writeFileSync(
      path.join(root, 'packages/cli/src/release-images.json'),
      JSON.stringify(document),
    );
    expect(() => readReleaseImages(root)).toThrow(message);
  });
});

describe('the image release script reads the plan', () => {
  it('names no image itself', () => {
    const script = read('infra/release/build-and-push.sh');
    expect(script).toContain('node infra/release/images.mjs');
    expect(script).not.toMatch(/^publish (web|gateway|runner) /mu);
  });

  it('signs and attests what release.yml verifies', () => {
    const script = read('infra/release/build-and-push.sh');
    const verified = read('.github/workflows/release.yml');
    for (const type of ['spdxjson', 'slsaprovenance']) {
      expect(verified).toContain(`cosign verify-attestation "$image" --type ${type}`);
      expect(script).toContain(`cosign attest --yes --type ${type}`);
    }
    expect(script).toContain('cosign sign --yes "$digest_ref"');
    // Only images.yml from an images-v* tag is an accepted signer, not any workflow of the repo.
    const signer = String.raw`/\.github/workflows/images\.yml@refs/tags/images-v`;
    expect(verified).toContain(signer);
    expect(read('.github/workflows/images.yml')).toContain(signer);
  });

  it('scans, describes and checks the provenance of every platform it builds', () => {
    const script = read('infra/release/build-and-push.sh');
    expect(script).toContain('for platform in $platforms; do');
    expect(script).toContain('syft --platform "$platform" "$digest_ref"');
    expect(script).toContain('sh infra/release/trivy-gate.sh --platform "$platform" "$digest_ref"');
    expect(script).toContain('(index .Provenance \\"$platform\\").SLSA');
    expect(script).toContain('check-provenance.mjs "$provenance"');
    expect(script).not.toContain('"linux/amd64").SLSA');
    expect(script).toContain('--provenance=mode=max,version=v0.2');
  });

  it('pushes by digest, gates the digest, and tags only after every image passed', () => {
    const script = read('infra/release/build-and-push.sh');
    expect(script).toContain('push-by-digest=true,name-canonical=true,push=true');
    expect(script).not.toMatch(/--push\b/u);
    expect(script).not.toMatch(/^\s+--tag /mu);
    const lastGate = script.lastIndexOf('verify_published "$digest_ref"');
    const tagLoop = script.indexOf('docker buildx imagetools create --tag "$tagged" "$digest_ref"');
    const buildLoop = script.indexOf('done 3< "$plan"', script.indexOf('publish "$name"'));
    expect(lastGate).toBeGreaterThan(0);
    expect(buildLoop).toBeGreaterThan(lastGate);
    expect(tagLoop).toBeGreaterThan(buildLoop);
    // The tag must name the digest that passed.
    expect(script.slice(tagLoop)).toContain('node infra/release/resolve-digest.mjs "$tagged"');
  });

  it('never moves a published tag: it probes every tag first, and keeps only its own revision', () => {
    const script = read('infra/release/build-and-push.sh');
    const probe = script.indexOf(
      'if published="$(node infra/release/resolve-digest.mjs "$tagged")"',
    );
    expect(probe).toBeGreaterThan(0);
    expect(probe).toBeLessThan(script.indexOf('publish() {'));
    expect(script).toContain('node infra/release/image-revision.mjs "$published"');
    expect(script).toContain('[ "$published_revision" != "$revision" ]');
    expect(script).toContain('--label "$revision_label"');
    expect(read('infra/release/resolve-digest.mjs')).toContain('ABSENT.test(reason) ? 3');
  });

  it('reads the revision an image index carries', () => {
    const label = (revision?: string) => ({
      config: { Labels: revision ? { 'org.opencontainers.image.revision': revision } : {} },
    });
    expect(imageRevision({ 'linux/amd64': label('abc'), 'linux/arm64': label('abc') })).toBe('abc');
    expect(imageRevision(label('abc'))).toBe('abc');
    expect(imageRevision({ 'linux/amd64': label('abc'), 'linux/arm64': label('def') })).toBeNull();
    expect(imageRevision({ 'linux/amd64': label() })).toBeNull();
    expect(imageRevision(null)).toBeNull();
  });

  it.each([
    [['--dry-run', '--platform', 'linux/amd64'], /pass --security skip/u],
    [['--image', 'web', '--security', 'skip'], /only a --dry-run may build/u],
    [
      ['--dry-run', '--security', 'skip', '--image', 'nope'],
      /--image nope is not in the release plan/u,
    ],
  ])('refuses %j', (args, message) => {
    const result = spawnSync(shell, ['infra/release/build-and-push.sh', ...args], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, REGISTRY: 'example.invalid' },
    });
    if (result.error) throw result.error;
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(message);
  });
});

describe('the release trivy gate (#373, docs/adr/0087)', () => {
  const gate = read('infra/release/trivy-gate.sh');
  const ci = read('.github/workflows/ci.yml');

  it('writes the gate flags in one script, and both callers run that script', () => {
    for (const flag of [
      '--exit-code 3',
      '--skip-db-update',
      '--severity HIGH,CRITICAL',
      '--ignore-unfixed',
      '--ignorefile "$root/.trivyignore.yaml"',
    ]) {
      expect(gate).toContain(flag);
    }
    for (const caller of ['infra/release/build-and-push.sh', 'infra/release/scan-images.sh']) {
      const script = read(caller);
      expect(script).toContain('sh infra/release/trivy-gate.sh --platform "$platform"');
      // No caller runs trivy with flags of its own.
      expect(script).not.toMatch(/^\s*trivy image/mu);
    }
  });

  it('scans every image of the release plan in a required pull-request job', () => {
    expect(read('infra/release/scan-images.sh')).toContain('node infra/release/images.mjs');
    const job = ci.slice(ci.indexOf('\n  image-scan:\n'), ci.indexOf('\n  full-e2e:\n'));
    expect(job).toContain('run: sh infra/release/scan-images.sh --platform linux/amd64');
    expect(ci).toMatch(/\n {4}needs:\s*\[[^\]]*\bimage-scan,[^\]]*\]\n {4}runs-on:/u);
  });

  it('records a build failure and still builds and scans every other image', () => {
    // Stand-ins for docker and trivy: the gateway build fails, everything else builds and passes.
    const bin = mkdtempSync(path.join(tmpdir(), 'aw-scan-images-'));
    temporary.push(bin);
    writeFileSync(
      path.join(bin, 'docker'),
      '#!/bin/sh\ncase "$*" in *agent-workspace-scan/gateway:local*) exit 1 ;; esac\nexit 0\n',
      { mode: 0o755 },
    );
    writeFileSync(path.join(bin, 'trivy'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const result = spawnSync(shell, ['infra/release/scan-images.sh'], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, PATH: [bin, process.env['PATH']].join(path.delimiter) },
    });
    if (result.error) throw result.error;
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('::error::gateway did not build, so it could not be scanned');
    expect(result.stderr).toContain('images that did not build or failed the trivy gate: gateway');
    const scanned = releasePlan().filter((image) => image.name !== 'gateway');
    expect(scanned.length).toBe(8);
    for (const image of scanned) expect(result.stdout).toContain(`passed: ${image.name}\n`);
    // Nine images through a POSIX shell: slower than the default 5 s on a Windows host.
  }, 60_000);

  it('names a database download failure as unscanned, never as a finding (#2592)', () => {
    // docker builds everything; trivy cannot download its database for the gateway, finds a fixable
    // HIGH in the tool-host, and passes everything else.
    const bin = mkdtempSync(path.join(tmpdir(), 'aw-scan-images-'));
    temporary.push(bin);
    writeFileSync(
      path.join(bin, 'trivy'),
      [
        '#!/bin/sh',
        'case "$*" in *--download-db-only*) [ -f "$AW_TEST_NO_DB" ] && exit 1; exit 0 ;; esac',
        'case "$*" in *agent-workspace-scan/gateway:local*) exit 9 ;; esac',
        'case "$*" in *agent-workspace-scan/tool-host:local*) exit 3 ;; esac',
        'exit 0',
        '',
      ].join('\n'),
      { mode: 0o755 },
    );
    // The download fails only while the gateway is scanned: the docker stub creates the flag on the
    // gateway build and removes it on the next image's build.
    const flag = path.join(bin, 'no-db');
    writeFileSync(
      path.join(bin, 'docker'),
      [
        '#!/bin/sh',
        `case "$*" in *agent-workspace-scan/gateway:local*buildx*|*buildx*agent-workspace-scan/gateway:local*) : > '${flag}' ;;`,
        `  *buildx*) rm -f '${flag}' ;; esac`,
        'exit 0',
        '',
      ].join('\n'),
      { mode: 0o755 },
    );
    const result = spawnSync(shell, ['infra/release/scan-images.sh'], {
      cwd: ROOT,
      encoding: 'utf8',
      env: {
        ...process.env,
        AW_TEST_NO_DB: flag,
        TRIVY_DB_RETRY_DELAY: '0',
        PATH: [bin, process.env['PATH']].join(path.delimiter),
      },
    });
    if (result.error) throw result.error;
    expect(result.status).toBe(1);
    expect(result.stdout).toContain(
      '::error::gateway was not scanned: trivy could not download its vulnerability database',
    );
    expect(result.stdout).not.toContain('::error::gateway has a fixable HIGH or CRITICAL finding');
    expect(result.stdout).toContain(
      '::error::tool-host has a fixable HIGH or CRITICAL finding; images-v* would refuse to publish it',
    );
    expect(result.stderr).toContain(
      'images that did not build or failed the trivy gate: gateway tool-host',
    );
  }, 60_000);

  it("tags each invocation uniquely, so concurrent jobs on one daemon never remove each other's image", () => {
    // Stand-ins for docker and trivy that log every docker call.
    const bin = mkdtempSync(path.join(tmpdir(), 'aw-scan-images-'));
    temporary.push(bin);
    const calls = path.join(bin, 'calls.log');
    writeFileSync(path.join(bin, 'docker'), `#!/bin/sh\necho "$*" >> '${calls}'\nexit 0\n`, {
      mode: 0o755,
    });
    writeFileSync(path.join(bin, 'trivy'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const run = () => {
      const result = spawnSync(shell, ['infra/release/scan-images.sh', '--image', 'gateway'], {
        cwd: ROOT,
        encoding: 'utf8',
        env: { ...process.env, PATH: [bin, process.env['PATH']].join(path.delimiter) },
      });
      if (result.error) throw result.error;
      expect(result.status).toBe(0);
    };
    run();
    run();
    const log = readFileSync(calls, 'utf8');
    const built = [...log.matchAll(/--tag (\S+)/gu)].map((match) => match[1]);
    const removed = [...log.matchAll(/^image rm (\S+)$/gmu)].map((match) => match[1]);
    expect(built).toHaveLength(2);
    expect(built[0]).toMatch(/^agent-workspace-scan\/gateway:local-[A-Za-z0-9]+$/u);
    expect(built[0]).not.toBe(built[1]);
    // Each invocation removes exactly the image it built.
    expect(removed).toEqual(built);
  }, 60_000);

  it('rebuilds every apt-get upgrade stage, so a warm cache never hides a published Debian fix', () => {
    // CVE-2026-109518: the shared daemon replayed an upgrade layer built before apt 2.6.2 existed.
    const bin = mkdtempSync(path.join(tmpdir(), 'aw-scan-images-'));
    temporary.push(bin);
    const calls = path.join(bin, 'calls.log');
    writeFileSync(path.join(bin, 'docker'), `#!/bin/sh\necho "$*" >> '${calls}'\nexit 0\n`, {
      mode: 0o755,
    });
    writeFileSync(path.join(bin, 'trivy'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const images = ['web', 'gateway', 'egress-proxy', 'tool-host', 'runtime-pi'];
    const result = spawnSync(
      shell,
      ['infra/release/scan-images.sh', ...images.flatMap((image) => ['--image', image])],
      {
        cwd: ROOT,
        encoding: 'utf8',
        env: { ...process.env, PATH: [bin, process.env['PATH']].join(path.delimiter) },
      },
    );
    if (result.error) throw result.error;
    expect(result.status).toBe(0);
    const filters: Record<string, string | undefined> = {};
    for (const line of readFileSync(calls, 'utf8').split('\n')) {
      const image = /^buildx build .*--tag agent-workspace-scan\/([^:]+):/u.exec(line)?.[1];
      if (image) filters[image] = /--no-cache-filter (\S+)/u.exec(line)?.[1];
    }
    expect(filters).toEqual({
      web: 'runtime-base',
      gateway: 'gateway',
      'egress-proxy': 'egress-proxy',
      'tool-host': 'tool-host',
      'runtime-pi': 'runtime',
    });
  }, 60_000);

  it('fails a build whose apt-get update cannot reach the mirror, instead of upgrading nothing', () => {
    // A nightly scan's runner could not resolve deb.debian.org; `apt-get update` only warned, the
    // upgrade applied nothing, and the egress proxy shipped 20 HIGH Debian findings.
    for (const dockerfile of [
      'Dockerfile',
      'gateway.Dockerfile',
      'egress-proxy.Dockerfile',
      'tool-host.Dockerfile',
      'runtime.Dockerfile',
    ]) {
      const updates = read(dockerfile)
        .split('\n')
        .filter((line) => !line.trimStart().startsWith('#') && line.includes('apt-get update'));
      expect(updates, dockerfile).not.toEqual([]);
      for (const line of updates)
        expect(line, dockerfile).toContain('apt-get update --error-on=any');
    }
    // The E2B templates replay those stages outside this gate, so they fail the same way.
    for (const template of ['infra/e2b/tool-host-template.mjs', 'infra/e2b/runtime-template.mjs']) {
      const source = read(template);
      expect(source, template).toContain("'apt-get update --error-on=any && ");
      expect(source, template).not.toContain("'apt-get update && ");
    }
  });

  it('builds with the packageManager pnpm, and keeps npm and corepack out of every final stage', () => {
    const packageManager = /^pnpm@(\d+\.\d+\.\d+)$/u.exec(
      (JSON.parse(read('package.json')) as { packageManager: string }).packageManager,
    )?.[1];
    expect(packageManager).toBeDefined();
    for (const dockerfile of [
      'Dockerfile',
      'gateway.Dockerfile',
      'egress-proxy.Dockerfile',
      'tool-host.Dockerfile',
      'runtime.Dockerfile',
    ]) {
      const source = read(dockerfile);
      expect(source).toContain(`corepack prepare pnpm@${packageManager!} --activate`);
      expect(source).not.toMatch(/^RUN pnpm prune/mu);
      // Every final stage deletes npm, npx and corepack.
      expect(source).toContain(
        'rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack',
      );
    }
    // The stages that launch connectors serve npx through pnpm dlx, with the same patched pnpm:
    // its native executable for the build's architecture, from a checksum-verified registry
    // tarball rather than through npm or corepack (ADR-0087 D1).
    for (const dockerfile of ['Dockerfile', 'runtime.Dockerfile']) {
      const source = read(dockerfile);
      expect(source).toContain(`ARG PNPM_VERSION=${packageManager!}\n`);
      for (const [arch, pkg] of [
        ['AMD64', 'x64'],
        ['ARM64', 'arm64'],
      ] as const) {
        expect(source).toMatch(new RegExp(`^ARG PNPM_SHA256_${arch}=[0-9a-f]{64}$`, 'mu'));
        expect(source).toContain(
          `FROM scratch AS pnpm-${arch.toLowerCase()}\nARG PNPM_VERSION\nARG PNPM_SHA256_${arch}\n` +
            `ADD --checksum=sha256:\${PNPM_SHA256_${arch}} \\\n` +
            `    https://registry.npmjs.org/@pnpm/exe.linux-${pkg}/-/exe.linux-${pkg}-\${PNPM_VERSION}.tgz /pnpm.tgz\n`,
        );
      }
      expect(source).toContain('FROM pnpm-${TARGETARCH} AS pnpm\n');
      expect(source).toContain('COPY infra/images/npx.mjs infra/images/npx-run-bin.mjs /opt/npx/');
      expect(source).toContain(
        'RUN --mount=type=bind,from=pnpm,source=/pnpm.tgz,target=/tmp/pnpm.tgz \\\n',
      );
      expect(source).toContain('ENV PNPM_CLI=/opt/pnpm/pnpm');
    }
    expect(read('gateway.Dockerfile')).not.toContain('npx.mjs');
    const [major, minor] = packageManager!.split('.').map(Number);
    // CVE-2026-82392 and CVE-2026-82393 are fixed in pnpm 11.11.0.
    expect(major! > 11 || (major === 11 && minor! >= 11)).toBe(true);
  });

  it('builds the engine port before core in the gateway image, which core imports', () => {
    const source = read('gateway.Dockerfile');
    expect(source).toContain('COPY packages/engine packages/engine\n');
    expect(source).toMatch(
      /COPY packages\/engine\/package\.json packages\/engine\/tsconfig\.json packages\/engine\/tsconfig\.build\.json /u,
    );
    const engine = source.indexOf('pnpm --filter @agent-workspace/engine build');
    expect(engine).toBeGreaterThan(-1);
    expect(engine).toBeLessThan(source.indexOf('pnpm --filter @agent-workspace/core build'));
  });

  it('runs the trivy version the release runs', () => {
    const version =
      /aquasecurity\/setup-trivy@[0-9a-f]{40} # v\S+\n(?: {8}if: .+\n)? {8}with:\n {10}version: (v\S+)\n/u;
    const released = version.exec(read('.github/workflows/images.yml'))?.[1];
    expect(released).toMatch(/^v\d+\.\d+\.\d+$/u);
    expect(version.exec(ci)?.[1]).toBe(released);
  });

  it('keeps each exception narrow, explained and expiring', () => {
    const ignore = read('.trivyignore.yaml');
    const entries = ignore.split(/^ {2}- id: /mu).slice(1);
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) {
      expect(entry).toMatch(/^ {4}paths:\n {6}- /mu);
      expect(entry).toMatch(/^ {4}statement: \S/mu);
      const expiry = /^ {4}expired_at: (\d{4}-\d{2}-\d{2})$/mu.exec(entry)?.[1];
      expect(expiry).toBeDefined();
      // An exception is re-decided within a year; an entry dated further out is a permanent one.
      const days = (Date.parse(expiry!) - Date.parse('2026-09-30')) / 86_400_000;
      expect(days).toBeGreaterThan(0);
      expect(days).toBeLessThanOrEqual(366);
    }
  });

  // A stand-in trivy that logs each call and fails its first `fails` database downloads.
  function fakeTrivy(fails: number, scanExit: number): { bin: string; calls: string } {
    const bin = mkdtempSync(path.join(tmpdir(), 'aw-trivy-gate-'));
    temporary.push(bin);
    const calls = path.join(bin, 'calls.log');
    const count = path.join(bin, 'count');
    writeFileSync(count, '0');
    writeFileSync(
      path.join(bin, 'trivy'),
      [
        '#!/bin/sh',
        `echo "$*" >> '${calls}'`,
        'case "$*" in *--download-db-only*)',
        `  n=$(cat '${count}'); n=$((n + 1)); echo "$n" > '${count}'`,
        `  [ "$n" -le ${fails} ] && exit 1; exit 0 ;;`,
        'esac',
        `exit ${scanExit}`,
        '',
      ].join('\n'),
      { mode: 0o755 },
    );
    return { bin, calls };
  }

  function runGate(bin: string, delay = '0') {
    const result = spawnSync(
      shell,
      ['infra/release/trivy-gate.sh', '--platform', 'linux/amd64', 'image:tag'],
      {
        cwd: ROOT,
        encoding: 'utf8',
        env: {
          ...process.env,
          TRIVY_DB_RETRY_DELAY: delay,
          PATH: [bin, process.env['PATH']].join(path.delimiter),
        },
      },
    );
    if (result.error) throw result.error;
    return result;
  }

  it('downloads the database first, then scans without updating it', () => {
    const { bin, calls } = fakeTrivy(0, 0);
    expect(runGate(bin).status).toBe(0);
    const log = readFileSync(calls, 'utf8').trim().split('\n');
    expect(log).toHaveLength(2);
    expect(log[0]).toContain('--download-db-only');
    expect(log[1]).toContain('--skip-db-update');
    expect(log[1]).toContain('--exit-code 3');
  });

  it('retries a failed database download and then scans', () => {
    const { bin, calls } = fakeTrivy(2, 0);
    expect(runGate(bin).status).toBe(0);
    const log = readFileSync(calls, 'utf8').trim().split('\n');
    expect(log.filter((line) => line.includes('--download-db-only'))).toHaveLength(3);
    expect(log.at(-1)).toContain('--skip-db-update');
  });

  it('exits 4 without scanning when the database cannot be downloaded', () => {
    const { bin, calls } = fakeTrivy(3, 0);
    const result = runGate(bin);
    expect(result.status).toBe(4);
    expect(result.stderr).toContain(
      'could not download its vulnerability database after 3 attempts',
    );
    const log = readFileSync(calls, 'utf8').trim().split('\n');
    expect(log).toHaveLength(3);
    expect(log.every((line) => line.includes('--download-db-only'))).toBe(true);
  });

  it('exits 3 on a finding', () => {
    const { bin } = fakeTrivy(0, 3);
    expect(runGate(bin).status).toBe(3);
  });

  it('refuses a retry delay that is not a whole number', () => {
    const { bin, calls } = fakeTrivy(0, 0);
    const result = runGate(bin, '1;x');
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('TRIVY_DB_RETRY_DELAY must be a whole number');
    expect(() => readFileSync(calls, 'utf8')).toThrow();
  });

  it.each([
    [[], /usage: trivy-gate.sh/u],
    [['image:tag'], /--platform is required/u],
    [['--platform', 'linux/amd64;x', 'image:tag'], /unsafe characters/u],
  ])('refuses %j', (args, message) => {
    const result = spawnSync(shell, ['infra/release/trivy-gate.sh', ...args], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    if (result.error) throw result.error;
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(message);
  });
});

describe('the image release workflow', () => {
  const workflow = read('.github/workflows/images.yml');

  it('runs only from an images-v tag on main that names the pinned version', () => {
    expect(workflow).toMatch(/^on:\n {2}push:\n {4}tags: \['images-v\*'\]\n/mu);
    expect(workflow).toContain('git merge-base --is-ancestor "$GITHUB_SHA" origin/main');
    // persist-credentials: false leaves no token for a later fetch of an internal repository;
    // fetch-depth: 0 already brought origin/main.
    expect(workflow).toContain('persist-credentials: false');
    expect(workflow).toContain('fetch-depth: 0');
    expect(workflow).not.toMatch(/git fetch/u);
    expect(workflow).toContain('"images-v$version"');
    expect(workflow).toContain('node infra/release/images.mjs --version');
  });

  it('publishes multi-arch through the release script, with least privilege and no stored secret', () => {
    expect(workflow).toMatch(/^permissions:\n {2}contents: read\n/mu);
    expect(workflow).toContain('sh infra/release/build-and-push.sh --tag "$VERSION"');
    expect(workflow).not.toContain('--security skip');
    expect(workflow).toContain('platforms: arm64');
    expect(workflow).not.toMatch(/secrets\./u);
    expect(workflow).toMatch(/packages: write/u);
    expect(workflow).toMatch(/id-token: write/u);
    expect(workflow).toMatch(/^ {4}environment: images-publish$/mu);
  });

  it('pins buildx and BuildKit', () => {
    expect(workflow).toMatch(
      /setup-buildx-action@[0-9a-f]{40} # v\S+\n(?: {8}if: .+\n)? {8}with:\n {10}version: v\d+\.\d+\.\d+\n/u,
    );
    expect(workflow).toMatch(/driver-opts: image=moby\/buildkit:v[\d.]+@sha256:[0-9a-f]{64}/u);
  });

  it('uploads the manifest, then proves an anonymous pull of every digest in it', () => {
    expect(workflow).toContain('name: platform-images-${{ steps.version.outputs.version }}');
    const verify = workflow.slice(workflow.indexOf('  verify-public:'));
    expect(verify).toContain('docker logout ghcr.io');
    expect(verify).toContain('docker buildx imagetools inspect "$reference"');
    expect(verify).toContain('Change visibility, Public');
    expect(verify).not.toMatch(/packages: write|docker login/u);
  });
});

describe('release helpers', () => {
  it('signs provenance only when BuildKit recorded one', () => {
    expect(isSlsaProvenance(null)).toBe(false);
    expect(isSlsaProvenance({ builder: { id: '' } })).toBe(false);
    expect(
      isSlsaProvenance({ builder: { id: 'x' }, buildType: 'https://mobyproject.org/buildkit@v1' }),
    ).toBe(true);
  });

  it('runs the generator smoke only when every pinned image is published, and skips otherwise', () => {
    expect(smokeDecision(['published', 'published', 'published', 'published'])).toBe('run');
    expect(smokeDecision(['not-public', 'not-public', 'not-public', 'not-public'])).toBe('skip');
    expect(smokeDecision(['published', 'unpublished', 'published', 'published'])).toBe('skip');
    expect(smokeDecision(['published', 'unreachable', 'published', 'published'])).toBe('skip');
    expect(smokeDecision(['not-found'])).toBe('skip');
    expect(smokeDecision([])).toBe('fail');
  });

  it('reads a registry bearer challenge', () => {
    expect(
      bearerChallenge(
        'Bearer realm="https://ghcr.io/token",service="ghcr.io",scope="repository:x:pull"',
      ),
    ).toEqual({ realm: 'https://ghcr.io/token', service: 'ghcr.io', scope: 'repository:x:pull' });
  });
});

describe('the generator smoke registry probe', () => {
  const noWait = { sleep: () => Promise.resolve() };
  const answer = (status: number, body: unknown = {}, headers: Record<string, string> = {}) =>
    new Response(status >= 300 ? null : JSON.stringify(body), { status, headers });
  /** A fake registry: each request takes the next answer, a response or an error to throw. */
  const scripted = (...answers: (Response | Error)[]) =>
    vi.fn((_url: string | URL | Request, init?: RequestInit) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      const next = answers.shift();
      if (next === undefined) return Promise.reject(new Error('unexpected request'));
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
    });

  it('retries a network error, 429 and 5xx, then succeeds', async () => {
    const fetch = scripted(new TypeError('fetch failed'), answer(503), answer(200));
    const response = await fetchWithRetry('https://ghcr.io/v2/', {}, { fetch, ...noWait });
    expect(response.status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('gives up after the last attempt', async () => {
    const fetch = scripted(answer(429), answer(502), answer(500));
    await expect(fetchWithRetry('https://ghcr.io/v2/', {}, { fetch, ...noWait })).rejects.toThrow(
      RegistryUnreachable,
    );
    expect(fetch).toHaveBeenCalledTimes(ATTEMPTS);
  });

  it('does not retry a 4xx answer', async () => {
    const fetch = scripted(answer(404));
    const response = await fetchWithRetry('https://ghcr.io/v2/', {}, { fetch, ...noWait });
    expect(response.status).toBe(404);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  const challenge = {
    'www-authenticate': 'Bearer realm="https://ghcr.io/token",service="ghcr.io"',
  };
  const cases: [string, () => (Response | Error)[]][] = [
    ['published', () => [answer(401, {}, challenge), answer(200, { token: 't' }), answer(200)]],
    ['not-public', () => [answer(401, {}, challenge), answer(403)]],
    [
      'unpublished',
      () => [answer(401, {}, challenge), answer(200, { token: 't' }), answer(404), answer(200)],
    ],
    [
      'not-found',
      () => [answer(401, {}, challenge), answer(200, { token: 't' }), answer(404), answer(404)],
    ],
    ['unreachable', () => [new TypeError('fetch failed'), answer(503), answer(503)]],
  ];
  it.each(cases)('reads %s', async (state, answers) => {
    const probe = await probeImage('ghcr.io', 'example/agent-workspace/web', '1.0.0', {
      fetch: scripted(...answers()),
      ...noWait,
    });
    expect(probe.state).toBe(state);
  });

  it('calls a registry owner missing only on a definite 404', async () => {
    const exists = (...answers: (Response | Error)[]) =>
      githubOwnerExists('example', { fetch: scripted(...answers), ...noWait });
    expect(await exists(answer(404))).toBe(false);
    expect(await exists(answer(200))).toBe(true);
    expect(await exists(answer(403))).toBe(true);
    expect(await exists(answer(503), answer(503), answer(503))).toBe(true);
  });
});
