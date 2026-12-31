// The lab: a private repo where strangers' projects are tested.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testCommit } from './results.mjs';
import { runner } from './tools.mjs';

const ENGINE = fileURLToPath(new URL('../taster/', import.meta.url));
const CONFIG = () => join(homedir(), '.taster', 'config.json');
const AUTHOR = ['-c', 'user.name=Taster', '-c', 'user.email=taster@localhost', '-c', 'commit.gpgsign=false'];

const CHECKS = `version: 1
environment:
  packages: [nodejs-22, npm, strace, git]
checks:
  taster:
    timeout: 20m
    network:
      egress: [registry.npmjs.org]
    outputs:
      report: { path: out-taster }
    script: |
      mkdir -p /tmp/engine
      git archive "$CHAINGUARD_BASE_REVISION" taster | tar -x -C /tmp/engine
      node /tmp/engine/taster/run.mjs
`;
const README = `# Taster lab

Taster pushes other people's projects to branches here, to test them in a Chainguard VM. **Do not check out or run those branches.**

\`main\` holds the engine. To allow a behaviour you have reviewed, add an exception to \`taster/allow.json\` on \`main\`.
`;

export function labRepo() {
  let repo = null;
  try { repo = JSON.parse(readFileSync(CONFIG(), 'utf8')).lab; } catch { /* not set up */ }
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? '')) throw new Error('there is no lab repo yet. Run "taster init" first');
  return repo;
}

const engineFiles = () => readdirSync(ENGINE).filter((f) => f.endsWith('.mjs'));
const lf = (text) => text.replace(/\r\n/g, '\n');

/** Open the lab in a temporary folder with no files checked out. */
export function openLab(repo, url = `https://github.com/${repo}.git`) {
  const dir = mkdtempSync(join(tmpdir(), 'taster-lab-'));
  const t = runner(dir);
  t.needGit('git init failed', 'init', '-q', '-b', 'taster-work');
  // Git can only resend a push after a sign-in challenge if all of it fits in this buffer.
  for (const [k, v] of [['http.postBuffer', '157286400'], ['core.autocrlf', 'false'], ['core.longpaths', 'true'], ['gc.auto', '0']]) t.needGit('git config failed', 'config', k, v);
  t.needGit('git remote failed', 'remote', 'add', 'origin', url);
  const found = t.git('fetch', '-q', '--depth', '1', 'origin', 'main:refs/remotes/origin/main').ok;
  return { dir, t, repo, base: found ? t.needGit('no main branch', 'rev-parse', 'origin/main') : null, close: () => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) };
}

/** Engine files on the lab's main branch that differ from this copy of Taster. */
export function outdated({ t }) {
  return engineFiles().filter((f) => {
    const there = t.git('show', `origin/main:taster/${f}`);
    return !there.ok || there.out !== lf(readFileSync(join(ENGINE, f), 'utf8')).trim();
  });
}

/** Add one file to the lab's index from memory. */
export function stage(t, dir, path, text) {
  const temp = join(dir, '.git', 'taster-blob');
  writeFileSync(temp, text);
  const id = t.needGit('git could not store a file', 'hash-object', '-w', '--no-filters', temp);
  t.needGit('git could not add a file', 'update-index', '--add', '--cacheinfo', `100644,${id},${path}`);
}

/** Commit the index on top of the lab's main, and point HEAD at it. */
export function commit(lab, message) {
  const tree = lab.t.needGit('git could not write the files', 'write-tree');
  const id = lab.t.needGit('git could not commit', ...AUTHOR, 'commit-tree', tree, ...(lab.base ? ['-p', lab.base] : []), '-m', message);
  lab.t.needGit('git could not update HEAD', 'update-ref', '--no-deref', 'HEAD', id);
  return id;
}

/** Create or refresh the lab repo, then prove that Chainguard can run its check. */
export async function init({ name = 'taster-lab', log = console.error }) {
  if (!/^[\w.-]+$/.test(name)) throw new Error('use a plain repository name');
  const t = runner(process.cwd());
  const owner = t.needGh('sign in with "gh auth login" first', 'api', 'user', '--jq', '.login');
  const repo = `${owner}/${name}`;
  const seen = t.gh('repo', 'view', repo, '--json', 'visibility', '--jq', '.visibility');
  if (!seen.ok) {
    log(`Creating the private repository ${repo}.`);
    t.needGh('could not create the repository', 'repo', 'create', repo, '--private', '--description', 'Private lab where Taster tests projects in a VM');
  } else if (seen.out !== 'PRIVATE') throw new Error(`${repo} is public. The lab must be private, because it holds other people's code`);

  const lab = openLab(repo);
  try {
    if (lab.base) {
      if (!lab.t.git('cat-file', '-e', 'origin/main:taster/run.mjs').ok) throw new Error(`${repo} already holds something else. Choose another name: taster init <name>`);
      lab.t.needGit('git could not read main', 'read-tree', 'origin/main');
    }
    if (!lab.base || outdated(lab).length) {
      for (const f of engineFiles()) stage(lab.t, lab.dir, `taster/${f}`, lf(readFileSync(join(ENGINE, f), 'utf8')));
      if (!lab.base) {
        // Exceptions belong to the lab's owner, so an existing list is never replaced.
        stage(lab.t, lab.dir, 'taster/allow.json', '{\n  "schema": 1,\n  "exceptions": []\n}\n');
        stage(lab.t, lab.dir, 'README.md', README);
      }
      stage(lab.t, lab.dir, '.chainguard/ci.yaml', CHECKS);
      const id = commit(lab, lab.base ? 'Update the Taster engine' : 'Set up the Taster lab');
      lab.t.needGit('could not push to the lab', 'push', '-q', 'origin', `${id}:refs/heads/main`);
      lab.base = id;
      lab.t.needGit('could not record main', 'update-ref', 'refs/remotes/origin/main', id);
      log('Put the engine on main.');
    } else lab.t.needGit('git could not update HEAD', 'update-ref', '--no-deref', 'HEAD', lab.base);

    log('Checking that Chainguard can run the lab.');
    const result = await testCommit({ dir: lab.dir, commit: lab.base, base: lab.base });
    if (result.outcome !== 'PASSED') throw new Error('Chainguard ran the lab check, but it did not pass');
  } catch (error) {
    if (/Chainguard could not start/.test(error.message)) {
      throw new Error(`${error.message}. Give the Chainguard GitHub app access to ${repo}, then run "taster init" again: https://github.com/settings/installations`);
    }
    throw error;
  } finally { lab.close(); }
  mkdirSync(dirname(CONFIG()), { recursive: true });
  writeFileSync(CONFIG(), `${JSON.stringify({ lab: repo }, null, 2)}\n`);
  return { repo };
}
