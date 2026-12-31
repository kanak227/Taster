// "taster clone": test a stranger's project before any of it runs here.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { commit, labRepo, openLab, outdated, stage } from './lab.mjs';
import { saveReceipt } from './receipts.mjs';
import { readReport, testCommit } from './results.mjs';
import { runner } from './tools.mjs';

/** Accept only a public GitHub address or owner/name. */
export function parseRepo(text) {
  const m = /^(?:https:\/\/github\.com\/)?([a-z\d](?:[a-z\d-]{0,38}))\/([\w.-]{1,100}?)(?:\.git)?\/?$/i.exec(text ?? '');
  return m && !/^\.+$/.test(m[2]) ? { owner: m[1], name: m[2], url: `https://github.com/${m[1]}/${m[2]}.git` } : null;
}

const DEPENDENCIES = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];

/** Reasons not to let npm work out a lockfile on this computer. */
export function unsafeToResolve(pkg) {
  if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) return 'package.json is missing or not valid';
  if (pkg.workspaces) return 'it uses workspaces, which are not supported yet';
  const plain = (spec) => typeof spec === 'string' && /^(npm:(@[\w.~-]+\/)?[\w.~-]+@)?[\w.^~<>=|*\s+-]*$/.test(spec);
  for (const field of DEPENDENCIES) {
    const bad = Object.entries(pkg[field] ?? {}).find(([, spec]) => !plain(spec));
    if (bad) return `${bad[0]} does not come from the npm registry`;
  }
  const deep = (o) => Object.values(o ?? {}).every((v) => (v && typeof v === 'object' ? deep(v) : plain(v) || /^\$[@\w./-]+$/.test(v)));
  return deep(pkg.overrides) ? null : 'its overrides point outside the npm registry';
}

/** Files that editors, shells and coding agents may obey as soon as a folder is opened. */
export const actsOnOpen = (paths) => paths.filter((p) => /(^|\/)(\.claude|\.cursor|\.vscode|\.idea|\.devcontainer|\.gemini|\.codex)\/|(^|\/)(CLAUDE(\.local)?\.md|AGENTS\.md|GEMINI\.md|\.mcp\.json|\.cursorrules|\.windsurfrules|\.envrc)$/i.test(p));

/** Say why a push to the lab failed, without guessing. */
export function pushProblem(error) {
  if (/GH013|push protection|secret/i.test(error)) return 'GitHub refused the copy for the lab, because it contains something that looks like a real secret';
  if (/GH001|large files|exceeds/i.test(error)) return 'GitHub refused the copy for the lab, because a file is too large';
  return 'the copy could not be sent to the lab. Check your connection and GitHub sign-in, then try again';
}

const local = (verdict, rule, detail, output) => ({
  schema: 1, mode: 'clone', verdict, lockHash: null, hosts: [], notes: [],
  findings: [{ level: verdict, rule, package: null, phase: null, detail }],
  untrustedOutput: output ? [{ step: rule, text: output.slice(-2000) }] : [],
});

/** Work out a lockfile from package.json alone, in an empty folder, without running any package code. */
function resolveLock(packageJson) {
  const dir = mkdtempSync(join(tmpdir(), 'taster-lock-'));
  try {
    writeFileSync(join(dir, 'package.json'), packageJson);
    const npm = spawnSync('npm install --package-lock-only --ignore-scripts --no-audit --no-fund --allow-git=none --allow-remote=none', { cwd: dir, shell: true, encoding: 'utf8', timeout: 5 * 60_000 });
    if (npm.status !== 0) return { error: npm.stderr ?? '' };
    return { lock: readFileSync(join(dir, 'package-lock.json')) };
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
}

/** Download into quarantine. Nothing in the project can run or change git's behaviour. */
function quarantine(url, dir) {
  mkdirSync(dir, { recursive: true });
  const t = runner(dir, { GIT_TERMINAL_PROMPT: '0', GIT_LFS_SKIP_SMUDGE: '1', GCM_INTERACTIVE: 'never' });
  t.needGit('git init failed', 'init', '-q', '--template=', '-b', 'main');
  const config = { 'core.symlinks': 'false', 'core.autocrlf': 'false', 'core.longpaths': 'true', 'core.hooksPath': '.git/no-hooks', 'submodule.recurse': 'false',
    'filter.lfs.smudge': '', 'filter.lfs.clean': '', 'filter.lfs.process': '', 'filter.lfs.required': 'false' };
  for (const [k, v] of Object.entries(config)) t.needGit('git config failed', 'config', k, v);
  // No credentials, so only public projects can be fetched.
  t.needGit('could not download the project. Is it a public GitHub repo?', '-c', 'credential.helper=', 'fetch', '-q', '--depth', '1', '--no-tags', '--no-recurse-submodules', url, 'HEAD');
  const id = t.needGit('no commit', 'rev-parse', 'FETCH_HEAD');
  t.needGit('no commit', 'update-ref', 'HEAD', id);
  const written = t.git('reset', '-q', '--hard', id);
  // Two names that clash on Windows, or a name it cannot hold, leave the copy different from what was tested.
  const exact = written.ok && t.git('status', '--porcelain').out === '';
  t.needGit('git remote failed', 'remote', 'add', 'origin', url);
  return { t, id, exact };
}

function move(from, to) {
  try { renameSync(from, to); } catch (error) {
    if (!['EXDEV', 'EPERM', 'EACCES'].includes(error.code)) throw error;
    cpSync(from, to, { recursive: true, verbatimSymlinks: true, errorOnExist: true, force: false });
    rmSync(from, { recursive: true, force: true, maxRetries: 5 });
  }
}

/**
 * source: { owner, name, url }. Returns the report, and the folder if the project was released.
 */
export async function clone({ source, folder, keep = false, cwd = process.cwd(), log = console.error }) {
  const target = resolve(cwd, folder ?? source.name);
  if (existsSync(target)) throw new Error(`${target} already exists`);
  const repo = labRepo();
  const label = `${source.owner}-${source.name}-${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}`;
  const held = join(homedir(), '.taster', 'quarantine', label);
  const lab = openLab(repo);
  let pushed = null;
  try {
    if (!lab.base) throw new Error('the lab repo is empty. Run "taster init" again');
    if (outdated(lab).length) throw new Error('the lab has a different version of the engine. Run "taster init" to update it');

    log(`Downloading ${source.owner}/${source.name} into quarantine.`);
    const { t, id, exact } = quarantine(source.url, held);
    const stop = (report) => finish(report);
    if (!exact) return stop(local('untested', 'files', 'some file names cannot be written on this computer, so the copy would not match what was tested'));

    const packageJson = t.gitBytes('show', `${id}:package.json`);
    if (!packageJson.ok) return stop(local('untested', 'package-json', 'there is no package.json at the top of the project'));
    let lock = t.gitBytes('show', `${id}:package-lock.json`);
    lock = lock.ok ? lock.out : null;
    const made = !lock;
    if (made) {
      let pkg = null;
      try { pkg = JSON.parse(packageJson.out); } catch { /* reported below */ }
      const problem = unsafeToResolve(pkg);
      if (problem) return stop(local('untested', 'package-source', `there is no package-lock.json, and ${problem}`));
      log('There is no package-lock.json, so npm is working one out. No package code runs.');
      const solved = resolveLock(packageJson.out);
      if (!solved.lock) return stop(local('untested', 'resolve', 'npm could not work out a package-lock.json', solved.error));
      lock = solved.lock;
    }

    // Copy git's own objects, so the lab gets the exact files, whatever .gitignore or .gitattributes say.
    lab.t.needGit('could not copy the project into the lab', 'fetch', '-q', '--depth', '1', '--no-tags', held, 'HEAD:refs/taster/target');
    lab.t.needGit('git could not read the lab', 'read-tree', lab.base);
    lab.t.needGit('git could not add the project', 'read-tree', '--prefix=target/', 'refs/taster/target');
    const entries = lab.t.needGit('git could not list files', 'ls-files', '-s', '-z', '--', 'target').split('\0').filter(Boolean).map((l) => [l.slice(0, 6), l.slice(l.indexOf('\t') + 1)]);
    const modules = entries.filter(([mode]) => mode === '160000').map(([, path]) => path);
    for (const path of modules) lab.t.needGit('git could not skip a submodule', 'update-index', '--force-remove', '--', path);
    if (made) stage(lab.t, lab.dir, 'target/package-lock.json', lock);
    stage(lab.t, lab.dir, 'job.json', `${JSON.stringify({ schema: 1, source: source.url, commit: id }, null, 2)}\n`);
    const tested = commit(lab, `Test ${source.owner}/${source.name}`);
    const branch = `clone/${label}`;
    const push = lab.t.git('push', '-q', 'origin', `${tested}:refs/heads/${branch}`);
    if (!push.ok) return stop(local('untested', 'push', pushProblem(push.err), push.err));
    pushed = branch;

    log('Testing it in the VM.');
    const run = await testCommit({ dir: lab.dir, commit: tested, base: lab.base });
    const report = await readReport({ ref: run.id, lockHash: `sha256:${createHash('sha256').update(lock).digest('hex')}` });
    const paths = entries.map(([, path]) => path.slice('target/'.length));
    const open = actsOnOpen(paths);
    report.notes = [...report.notes,
      ...(made ? ['The project has no package-lock.json. Taster created one with the newest versions its package.json allows'] : []),
      ...(modules.length ? ['It uses git submodules, which were not downloaded or tested'] : []),
      ...(open.length ? [`Read these before opening the project in an editor or agent, because they can give it instructions or run commands: ${open.slice(0, 5).join(', ')}${open.length > 5 ? ` and ${open.length - 5} more` : ''}`] : [])];
    return finish(report, { made, lock, paths });
  } finally {
    if (pushed && !keep) lab.t.git('push', '-q', 'origin', '--delete', pushed);
    lab.close();
  }

  function finish(report, release) {
    const dir = join(homedir(), '.taster', 'reports');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `clone-${label}.json`);
    if (report.verdict !== 'clean') {
      writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
      return { report, file, held };
    }
    if (release.made) writeFileSync(join(held, 'package-lock.json'), release.lock);
    if (release.paths.includes('.npmrc')) {
      // The VM tested the project without it, and it could send npm to another registry.
      rmSync(join(held, '.npmrc'), { force: true });
      report.notes.push('Removed the .npmrc file, because npm settings from a stranger can redirect downloads');
    }
    writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
    move(held, target);
    saveReceipt(target, { verdict: 'clean', approvedBy: 'taster', reportUrl: source.url });
    return { report, file, target, receipt: true };
  }
}
