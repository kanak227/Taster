import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { branchName, current, parseSpec, updateTitle } from '../cli/update.mjs';
import { actsOnOpen, parseRepo, pushProblem, unsafeToResolve } from '../cli/clone.mjs';
import { crossCheck, tasterState, verifyReport } from '../cli/results.mjs';

test('accepts plain package specs only', () => {
  assert.deepEqual(parseSpec('express@5.1.0'), { name: 'express', version: '5.1.0' });
  assert.deepEqual(parseSpec('@types/node@22.0.0-rc.1'), { name: '@types/node', version: '22.0.0-rc.1' });
  for (const bad of [undefined, '', 'express', 'express@', 'a@1 && calc', 'a@1;b', 'a@$(x)', 'a@%PATH%', '--global@1', 'a@--force', 'a@git+ssh://x', 'a@file:../x', 'a@^1', 'a@1\nb', '@a@1', 'a/b@1', 'a@npm:b@1']) {
    assert.equal(parseSpec(bad), null, String(bad));
  }
});
test('knows the current version and whether it is pinned', () => {
  const lock = { packages: { 'node_modules/a': { version: '1.2.3' } } };
  assert.deepEqual(current({ dependencies: { a: '1.2.3' } }, lock, 'a'), { exact: true, version: '1.2.3' });
  assert.deepEqual(current({ devDependencies: { a: '^1.2.0' } }, lock, 'a'), { exact: false, version: '1.2.3' });
  assert.deepEqual(current({}, lock, 'b'), { exact: false, version: null });
});
test('branch names are valid for git', () => {
  assert.equal(branchName({ name: '@types/node', version: '1.0.0' }), 'taster/types-node-1.0.0');
  assert.doesNotMatch(branchName({ name: 'a', version: '1..lock' }), /\.\.|\.lock$/);
});

const report = (over) => ({ schema: 1, verdict: 'clean', lockHash: 'h', findings: [], notes: [], hosts: [], ...over });
test('a clean report must be well formed and match the lockfile', () => {
  assert.equal(verifyReport(report(), 'h').verdict, 'clean');
  for (const bad of [null, {}, 'x', report({ schema: 2 }), report({ verdict: 'safe' }), report({ findings: null }), report({ lockHash: 'other' }), report({ findings: [{}] })]) {
    assert.equal(verifyReport(bad, 'h').verdict, 'untested');
  }
  assert.equal(verifyReport(report({ verdict: 'blocked', lockHash: 'other' }), 'h').verdict, 'blocked');
});

// Shape taken from a real "chainctl checks egress -o json" record.
const record = (egress) => [{ workflow: 'ci', check: 'taster', attempt: 1, egress }];
const denied = { dns: [{ qname: 'example.com', count: '4', verdict: 'deny' }], tcp: [{ ip: '192.0.2.1', port: 443, count: '1', verdict: 'deny' }] };
test('a refused host that Taster did not report turns clean into ask', () => {
  assert.equal(crossCheck(report(), record({})).verdict, 'clean');
  assert.equal(crossCheck(report(), record({ dns: [{ qname: 'registry.npmjs.org', verdict: 'allow' }] })).verdict, 'clean');
  assert.equal(crossCheck(report(), record(denied)).verdict, 'ask');
  assert.equal(crossCheck(report({ hosts: ['example.com', '192.0.2.1'] }), record(denied)).verdict, 'clean');
  assert.equal(crossCheck(report({ hosts: ['example.com'] }), record(denied)).findings.length, 1);
});
test('a missing network record is not a pass, and never softens a verdict', () => {
  for (const r of [null, [], {}, [{ check: 'other', egress: {} }]]) assert.equal(crossCheck(report(), r).verdict, 'untested');
  assert.equal(crossCheck(report({ verdict: 'blocked' }), null).verdict, 'blocked');
});

test('waits for the right commit and the right check', () => {
  const s = (over) => ({ revision: 'c', phase: 'DONE', checks: [{ check: 'taster', phase: 'DONE', outcome: 'PASSED' }], ...over });
  assert.equal(tasterState(s(), 'c').state, 'done');
  assert.equal(tasterState(s(), 'other').state, 'waiting');
  assert.equal(tasterState(null, 'c').state, 'waiting');
  assert.equal(tasterState(s({ checks: [{ check: 'taster', phase: 'RUNNING' }] }), 'c').state, 'running');
  assert.equal(tasterState(s({ checks: [] }), 'c').state, 'missing');
});

test('the printed settings turn the guard on and fail closed', async () => {
  const { settings } = await import('../cli/taster.mjs');
  const [entry] = settings('/x/guard.mjs').hooks.PreToolUse;
  for (const tool of ['Bash', 'PowerShell', 'Monitor', 'Write', 'Edit', 'Read']) assert.ok(entry.matcher.split('|').includes(tool));
  assert.deepEqual([entry.hooks[0].command, entry.hooks[0].args, entry.hooks[0].onFailure], ['node', ['/x/guard.mjs'], 'block']);
});
test('approve refuses to run without a person at a terminal', () => {
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('../cli/taster.mjs', import.meta.url)), 'approve'], { input: 'taster\n', encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /only a person/);
});
test('the skill stays short', () => {
  assert.ok(readFileSync(new URL('../claude/skills/taster/SKILL.md', import.meta.url), 'utf8').split('\n').length <= 100);
});

test('accepts only public GitHub addresses', () => {
  for (const good of ['https://github.com/a/b', 'https://github.com/a/b.git', 'a/b', 'https://github.com/a/b/']) assert.equal(parseRepo(good)?.url, 'https://github.com/a/b.git', good);
  for (const bad of [undefined, '', 'a', 'http://github.com/a/b', 'https://github.com.evil.example/a/b', 'https://evil@github.com/a/b', 'ssh://git@github.com/a/b', 'git@github.com:a/b', 'file:///a/b', '--upload-pack=x/b', 'a/..', 'ext::sh -c x', 'a/b/c', 'a/b;c', 'https://gitlab.com/a/b']) {
    assert.equal(parseRepo(bad), null, String(bad));
  }
});
test('npm may only resolve plain registry versions on this computer', () => {
  assert.equal(unsafeToResolve({ dependencies: { a: '^1.0.0', b: '>=1 <2 || 3.x', c: 'latest', d: 'npm:@x/y@^2', e: '*', f: '' }, overrides: { a: { b: '1.0.0' }, c: '$c' } }), null);
  for (const spec of ['git+https://github.com/a/b', 'a/b', 'github:a/b', 'https://x.example/a.tgz', 'file:../a', 'link:../a', 'workspace:*', 'git@github.com:a/b.git', 'npm:a@github:b/c', 5]) {
    for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'overrides']) assert.ok(unsafeToResolve({ [field]: { a: spec } }), `${field} ${spec}`);
  }
  for (const bad of [null, [], 'x', { workspaces: ['a'] }]) assert.ok(unsafeToResolve(bad));
});
test('points out files that act when a folder is opened', () => {
  const paths = ['CLAUDE.md', 'docs/AGENTS.md', '.claude/settings.json', '.vscode/tasks.json', '.mcp.json', '.envrc'];
  assert.deepEqual(actsOnOpen([...paths, 'src/index.js', 'README.md', 'claude.js']), paths);
});
test('a failed push is only blamed on a secret when GitHub says so', () => {
  assert.match(pushProblem('remote: error: GH013: Repository rule violations found\nremote: - Push cannot contain secrets'), /real secret/);
  assert.match(pushProblem('remote: error: GH001: Large files detected.'), /too large/);
  assert.doesNotMatch(pushProblem('error: RPC failed; HTTP 401 curl 22\nfatal: the remote end hung up unexpectedly'), /secret|large/);
});
test('the pull request title names real versions, and never odd lockfile text', () => {
  const latest = { name: 'ejs', version: 'latest' };
  assert.equal(updateTitle(latest, '3.1.10', '7.0.2'), 'Update ejs from 3.1.10 to 7.0.2');
  assert.equal(updateTitle(latest, null, '7.0.2'), 'Update ejs to 7.0.2');
  assert.equal(updateTitle(latest, '1.0.0\nx', '2.0.0; rm -rf'), 'Update ejs to latest');
});
