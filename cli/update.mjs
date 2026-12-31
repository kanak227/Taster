// "taster update" and "taster status": test a package update through a pull request.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { saveReceipt } from './receipts.mjs';
import { waitForReport } from './results.mjs';

/** Only plain "name@version" is accepted, so nothing here can become a shell command. */
export function parseSpec(spec) {
  const m = /^((?:@[a-z0-9~_][\w.~-]*\/)?[a-z0-9~_][\w.~-]*)@([\w][\w.+-]*)$/i.exec(spec ?? '');
  return m ? { name: m[1], version: m[2] } : null;
}

export const branchName = ({ name, version }) => `taster/${name.replace(/^@/, '').replace(/[^\w.-]+/g, '-')}-${version}`.replace(/\.{2,}|\.lock$|\.$/g, '-');

/** What the project asks for now, and which version it really has. */
export function current(pkg, lock, name) {
  const wanted = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'].map((k) => pkg?.[k]?.[name]).find(Boolean) ?? null;
  return { exact: /^\d+\.\d+\.\d+[\w.+-]*$/.test(wanted ?? ''), version: lock?.packages?.[`node_modules/${name}`]?.version ?? null };
}

function tools(cwd) {
  const call = (cmd, args) => {
    const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (r.error?.code === 'ENOENT') throw new Error(`${cmd} is not installed`);
    return { ok: r.status === 0, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
  };
  const need = (cmd, args, why) => { const r = call(cmd, args); if (!r.ok) throw new Error(`${why}${r.err ? `: ${r.err.split('\n')[0]}` : ''}`); return r.out; };
  return { git: (...a) => call('git', a), needGit: (why, ...a) => need('git', a, why), needGh: (why, ...a) => need('gh', a, why), gh: (...a) => call('gh', a) };
}

/** Hash the committed bytes, which are what the VM sees, not the Windows working copy. */
const lockHashOf = (cwd) => `sha256:${createHash('sha256').update(execFileSync('git', ['show', 'HEAD:package-lock.json'], { cwd, maxBuffer: 64 * 1024 * 1024 })).digest('hex')}`;

function checkRepo(t, cwd) {
  const top = t.needGit('this is not a git repository', 'rev-parse', '--show-toplevel');
  if (realpathSync.native(top) !== realpathSync.native(cwd)) throw new Error(`run this from the top of the repository: ${top}`);
  for (const file of ['package.json', 'package-lock.json', 'taster/run.mjs']) {
    if (!t.git('cat-file', '-e', `HEAD:${file}`).ok) throw new Error(`${file} is not committed here${file.startsWith('taster/') ? '. Install the Taster check first' : ''}`);
  }
}

async function report(t, cwd, prUrl, log) {
  const commit = t.needGit('no commit', 'rev-parse', 'HEAD');
  let last = '';
  const result = await waitForReport({ prUrl, commit, lockHash: lockHashOf(cwd), onWait: (s) => { if (s !== last) log(s === 'running' ? 'The VM is testing it now.' : 'Waiting for the check to start.'); last = s; } });
  const dir = join(homedir(), '.taster', 'reports');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${prUrl.replace(/^https:\/\/github\.com\//, '').replace(/[^\w.-]+/g, '-')}-${commit.slice(0, 12)}.json`);
  writeFileSync(file, `${JSON.stringify({ ...result, reportUrl: prUrl }, null, 2)}\n`);
  let receipt = false;
  // The receipt describes the files on disk, so they must be the ones that were tested.
  if (result.verdict === 'clean' && t.git('status', '--porcelain', '--', 'package.json', 'package-lock.json').out === '') {
    saveReceipt(cwd, { verdict: 'clean', approvedBy: 'taster', reportUrl: prUrl });
    receipt = true;
  }
  return { report: result, file, prUrl, receipt };
}

export async function update({ spec, cwd = process.cwd(), dryRun = false, log = console.error }) {
  const wanted = parseSpec(spec);
  if (!wanted) throw new Error('use a package name and version, such as express@5.1.0');
  const t = tools(cwd);
  checkRepo(t, cwd);
  if (t.needGit('git status failed', 'status', '--porcelain')) throw new Error('commit or stash your changes first');
  const from = t.needGit('you are not on a branch', 'symbolic-ref', '--short', 'HEAD');
  if (!dryRun) {
    const pushed = t.git('ls-remote', '--heads', 'origin', `refs/heads/${from}`).out.split(/\s/)[0];
    if (pushed !== t.needGit('no commit', 'rev-parse', 'HEAD')) throw new Error(`push ${from} first, so the pull request shows only the update`);
    t.needGh('sign in with "gh auth login" first', 'auth', 'status');
  }

  const read = (file) => JSON.parse(readFileSync(join(cwd, file), 'utf8'));
  const before = current(read('package.json'), read('package-lock.json'), wanted.name);
  const branch = branchName(wanted);
  t.needGit(`could not create ${branch}. Delete it if it is from an earlier try`, 'switch', '-c', branch);
  let committed = false;
  try {
    log(`Resolving ${wanted.name}@${wanted.version} without running any of its code.`);
    const npm = spawnSync(`npm install ${wanted.name}@${wanted.version} --package-lock-only --ignore-scripts --no-audit --no-fund${before.exact ? ' --save-exact' : ''}`, { cwd, shell: true, encoding: 'utf8', timeout: 5 * 60_000 });
    if (npm.status !== 0) {
      const conflict = /\bERESOLVE\b/.test(npm.stderr);
      const finding = conflict ? { level: 'breaks', rule: 'peer-conflict', detail: 'another package in this project does not accept that version' }
        : { level: 'untested', rule: 'resolve', detail: 'npm could not find or resolve that version' };
      return { report: { schema: 1, mode: 'update', verdict: finding.level, lockHash: null, findings: [{ package: spec, phase: null, ...finding }], notes: [], untrustedOutput: [{ step: 'resolve', text: npm.stderr.slice(-2000) }] } };
    }
    const after = current(read('package.json'), read('package-lock.json'), wanted.name);
    if (after.version === before.version) throw new Error(`the project already uses ${wanted.name} ${before.version}`);
    t.needGit('could not stage the update', 'add', 'package.json', 'package-lock.json');
    t.needGit('could not commit the update', 'commit', '-m', `Update ${wanted.name} to ${wanted.version}`);
    committed = true;
    if (dryRun) return { dryRun: true, branch };
    t.needGit('could not push the update', 'push', '-u', 'origin', branch);
    const url = t.needGh('could not open the pull request', 'pr', 'create', '--base', from, '--head', branch,
      '--title', `Update ${wanted.name} to ${wanted.version}`, '--body', 'Opened by Taster to test this update in a VM. Do not merge until the `taster` check passes.')
      .split('\n').map((l) => l.trim()).find((l) => /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+$/.test(l));
    if (!url) throw new Error('GitHub did not return the pull request address');
    log(`Opened ${url}`);
    return await report(t, cwd, url, log);
  } finally {
    // The tree was clean before, so these two files hold only npm's changes.
    if (!committed) {
      t.git('restore', '--staged', '--worktree', 'package.json', 'package-lock.json');
      t.git('switch', from);
      t.git('branch', '-d', branch);
    }
  }
}

/** Read the result for the pull request of the current branch, after a fix is pushed. */
export async function status({ cwd = process.cwd(), log = console.error }) {
  const t = tools(cwd);
  checkRepo(t, cwd);
  const pr = JSON.parse(t.needGh('this branch has no pull request', 'pr', 'view', '--json', 'url,headRefOid'));
  if (pr.headRefOid !== t.needGit('no commit', 'rev-parse', 'HEAD')) throw new Error('push your latest commit first');
  if (!existsSync(join(cwd, 'package-lock.json'))) throw new Error('package-lock.json is missing');
  return report(t, cwd, pr.url, log);
}
