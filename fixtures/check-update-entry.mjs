// Runs the real entry point on two real commits, the way a pull request does.
import { spawnSync } from 'node:child_process';
import { cpSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const repo = '/var/tmp/entry-repo', engine = resolve('taster/run.mjs');
const run = (cmd, args, env = {}) => spawnSync(cmd, args, { cwd: repo, encoding: 'utf8', env: { ...process.env, ...env } });
const git = (...args) => {
  const r = run('git', ['-c', 'user.name=ci', '-c', 'user.email=ci@example.invalid', ...args]);
  if (r.status !== 0) throw new Error(`git ${args[0]}: ${r.stderr}`);
  return r.stdout.trim();
};
const commit = (from) => { cpSync(from, repo, { recursive: true }); git('add', '-A'); git('commit', '-qm', from); return git('rev-parse', 'HEAD'); };

cpSync('fixtures/update-bad/base', repo, { recursive: true });
git('init', '-q');
const base = commit('fixtures/update-bad/base');
const quiet = run('node', [engine], { CHAINGUARD_BASE_REVISION: base });
commit('fixtures/update-bad/new');
const changed = run('node', [engine], { CHAINGUARD_BASE_REVISION: base });
const report = JSON.parse(readFileSync(join(repo, 'out-taster/report.json'), 'utf8'));
rmSync(repo, { recursive: true, force: true });

const pass = quiet.status === 0 && quiet.stdout.includes('nothing to test')
  && changed.status === 1 && report.mode === 'update' && report.verdict === 'blocked';
console.log(`unchanged lockfile: exit ${quiet.status}. update: exit ${changed.status}, verdict ${report.verdict}`);
if (!pass) console.log(JSON.stringify({ quiet: quiet.stderr, changed: changed.stderr, report }, null, 2));
console.log(`::sandbox-summary::\nUpdate entry point: ${pass ? 'as expected' : 'WRONG'}\n::end-sandbox-summary::`);
process.exitCode = pass ? 0 : 1;
