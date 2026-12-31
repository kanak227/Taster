// Entry point: pick the mode, run the stages, always leave a report.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { judge } from './judge.mjs';
import { checkLock, projectSteps } from './plan.mjs';
import { buildReport, renderLog } from './report.mjs';
import * as vm from './stages.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REGISTRY = 'registry.npmjs.org';

const registryAddresses = async () => {
  try { return (await lookup(REGISTRY, { all: true })).map((a) => a.address); } catch { return []; }
};

/** Run one project in the VM and return its report. */
export async function testProject({ target, mode = 'clone', deadline = Date.now() + 8 * 60_000, startSeconds }) {
  const input = { steps: [], events: [], problems: [], notes: [], registry: [REGISTRY], ownNames: [hostname().toLowerCase()] };
  const compatibility = {}, untrustedOutput = [];
  let lockHash = null;
  try {
    input.allow = JSON.parse(readFileSync(join(HERE, 'allow.json'), 'utf8')).exceptions;
    const lock = vm.readPlain(join(target, 'package-lock.json'));
    if (lock) lockHash = `sha256:${createHash('sha256').update(lock).digest('hex')}`;
    const pkgText = vm.readPlain(join(target, 'package.json'));
    let pkg = null;
    try { pkg = JSON.parse(pkgText); } catch { /* reported below */ }
    if (!pkg || typeof pkg !== 'object') input.problems.push({ rule: 'package-json', detail: 'package.json is missing or not valid' });
    input.problems.push(...checkLock(lock?.toString('utf8') ?? null, (p) => vm.readPlain(join(target, p)) !== null));

    const left = () => Math.floor((deadline - Date.now()) / 1000);
    if (!input.problems.length) {
      const box = vm.setup(target);
      input.registry.push(...await registryAddresses());
      if (!vm.download(box, Math.max(1, Math.min(180, left())))) {
        input.problems.push({ rule: 'download', detail: 'npm could not download the packages' });
      } else {
        const installs = vm.findInstallSteps(box.dir);
        input.awsSdk = installs.awsSdk;
        const project = projectSteps(pkg, {
          hasServerJs: vm.readPlain(join(target, 'server.js')) !== null,
          hasGyp: vm.readPlain(join(target, 'binding.gyp')) !== null,
          importable: vm.importable(box.dir, pkg),
        });
        input.problems.push(...project.problems);
        input.bait = vm.plantBait(box);
        for (const step of [...installs.steps, ...project.steps]) {
          const limit = Math.min(step.id === 'start' && startSeconds ? startSeconds : step.seconds, left());
          if (limit < 5) { input.steps.push({ ...step, status: 'not-run' }); continue; }
          const r = await vm.runStep(box, step, limit);
          // Cut short by the engine's own deadline, so it did not get its full time.
          if (r.step.status === 'ok' && step.longRunning && limit < Math.min(step.seconds, startSeconds ?? step.seconds) && left() <= 0) r.step.status = 'timeout';
          input.steps.push(r.step);
          input.events.push(...r.events);
          if (r.leftRunning) input.notes.push(`${step.id} left programs running in the background`);
          if (r.compat) compatibility[r.compat] = r.step.status === 'ok' ? 'pass' : 'fail';
          if (r.output) untrustedOutput.push({ step: step.id, text: r.output });
        }
        input.registry.push(...await registryAddresses());
      }
    }
  } catch (error) {
    input.problems.push({ rule: 'engine-error', detail: `Taster itself failed: ${error.message}` });
  }
  return buildReport({ mode, lockHash, result: judge(input), compatibility, untrustedOutput });
}

function finish(report, repo) {
  mkdirSync(join(repo, 'out-taster'), { recursive: true });
  writeFileSync(join(repo, 'out-taster', 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(renderLog(report));
  process.exitCode = report.verdict === 'clean' ? 0 : 1;
}

/** Leave time to write the report before Chainguard stops the check. */
export function engineDeadline(value, now = Date.now()) {
  const end = Date.parse(value ?? '');
  return Number.isNaN(end) ? now + 8 * 60_000 : end - 60_000;
}

async function main() {
  const repo = process.cwd();
  const base = process.env.CHAINGUARD_BASE_REVISION ?? '';
  if (existsSync(join(repo, 'target')) && existsSync(join(repo, 'job.json'))) {
    // Stops the target from reading the repo to learn that it is being tested.
    for (const dir of [repo, HERE]) chmodSync(dir, 0o700);
    finish(await testProject({ target: join(repo, 'target'), deadline: engineDeadline(process.env.CG_DEADLINE) }), repo);
    return;
  }
  const diff = /^[0-9a-f]{40,64}$/.test(base)
    ? spawnSync('git', ['diff', '--quiet', base, 'HEAD', '--', 'package-lock.json'], { cwd: repo }).status : null;
  if (diff === 0) {
    console.log('::sandbox-summary::\nTaster: package-lock.json did not change, so there was nothing to test.\n::end-sandbox-summary::');
    return;
  }
  const detail = diff === 1 ? 'package-lock.json changed, but testing updates is not built yet' : 'could not compare with the base commit';
  finish(buildReport({ mode: 'update', result: judge({ problems: [{ rule: 'mode', detail }] }) }), repo);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
