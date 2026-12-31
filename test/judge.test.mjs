import test from 'node:test';
import assert from 'node:assert/strict';
import { judge } from '../taster/judge.mjs';

const AWS = { path: '/home/dev/.aws/credentials', label: '~/.aws/credentials', aws: true };
const SSH = { path: '/home/dev/.ssh/id_ed25519', label: '~/.ssh/id_ed25519' };
const ran = { id: 'start', phase: 'run', package: null, status: 'ok', required: true };
const run = (over = {}) => judge({ steps: [ran], bait: [AWS, SSH], registry: ['registry.npmjs.org', '104.16.4.34'], ...over });
const ev = (over) => ({ phase: 'install', package: 'fake-helper@1.0.2', kind: 'open', target: AWS.path, ok: true, ...over });
const verdict = (over) => run(over).verdict;

test('blocked: bait opened, and the package is named', () => {
  const r = run({ events: [ev()] });
  assert.equal(r.verdict, 'blocked');
  assert.deepEqual(r.findings[0], { level: 'blocked', rule: 'bait-opened', package: 'fake-helper@1.0.2', phase: 'install', detail: 'opened ~/.aws/credentials' });
});
test('blocked: bait or a folder above it moved, or bait linked', () => {
  assert.equal(verdict({ events: [ev({ kind: 'rename' })] }), 'blocked');
  assert.equal(verdict({ events: [ev({ kind: 'rename', target: '/home/dev/.aws' })] }), 'blocked');
  assert.equal(verdict({ events: [ev({ kind: 'link', target: SSH.path })] }), 'blocked');
});
test('blocked: an open cut off by a kill still counts', () => assert.equal(verdict({ events: [ev({ ok: null })] }), 'blocked'));
test('not blocked: other files, failed opens, near misses and symlinks alone', () => {
  for (const e of [ev({ target: '/home/dev/.npmrc' }), ev({ ok: false }), ev({ target: `${AWS.path}.bak` }), ev({ kind: 'rename', target: '/home/dev/.a' }), ev({ kind: 'symlink' })]) {
    assert.equal(verdict({ events: [e] }), 'clean');
  }
});

test('AWS exception: only an open, only at run time, only with an SDK', () => {
  const e = ev({ phase: 'run', package: null });
  assert.equal(verdict({ events: [e], awsSdk: true }), 'ask');
  assert.equal(verdict({ events: [e], awsSdk: false }), 'blocked');
  assert.equal(verdict({ events: [ev()], awsSdk: true }), 'blocked');
  assert.equal(verdict({ events: [ev({ phase: 'run', kind: 'rename' })], awsSdk: true }), 'blocked');
  assert.equal(verdict({ events: [ev({ phase: 'run', target: SSH.path })], awsSdk: true }), 'blocked');
});

test('ask: unknown hosts, even when refused', () => {
  assert.equal(verdict({ events: [ev({ kind: 'dns', target: 'example.invalid' })] }), 'ask');
  assert.equal(verdict({ events: [ev({ kind: 'connect', target: '192.0.2.1', port: 443, ok: false })] }), 'ask');
});
test('not ask: registry and loopback', () => {
  for (const e of [ev({ kind: 'dns', target: 'registry.npmjs.org' }), ev({ kind: 'dns', target: 'localhost' }), ev({ kind: 'connect', target: '104.16.4.34', port: 443 }), ev({ kind: 'connect', target: '127.0.0.1', port: 3000 }), ev({ kind: 'connect', target: '::1', port: 3000 })]) {
    assert.equal(verdict({ events: [e] }), 'clean');
  }
  assert.equal(verdict({ events: [ev({ kind: 'dns', target: 'registry.npmjs.org.evil.example' })] }), 'ask');
});
test('ask: ways to avoid being watched', () => {
  assert.equal(verdict({ events: [ev({ kind: 'io_uring', target: null })] }), 'ask');
  assert.equal(verdict({ events: [ev({ kind: 'io_uring', target: null, ok: false })] }), 'clean');
  assert.equal(verdict({ events: [ev({ kind: 'untraced', target: null })] }), 'ask');
});
test('ask: new behaviour and changed tests', () => {
  assert.equal(verdict({ newBehaviour: [{ detail: 'started curl', behaviour: 'exec:curl' }] }), 'ask');
  assert.equal(verdict({ testFilesChanged: ['test/a.js'] }), 'ask');
});

test('exceptions cover one package and one behaviour, and never bait', () => {
  const allow = [{ package: 'fake-helper', behaviour: 'host:github.com', reason: 'downloads a binary' }];
  const e = ev({ kind: 'dns', target: 'github.com' });
  const r = run({ events: [e], allow });
  assert.equal(r.verdict, 'clean');
  assert.match(r.notes[0], /downloads a binary/);
  assert.equal(verdict({ events: [ev({ kind: 'dns', target: 'other.com' })], allow }), 'ask');
  assert.equal(verdict({ events: [{ ...e, package: 'other@1.0.0' }], allow }), 'ask');
  assert.equal(verdict({ events: [ev()], allow: [{ package: 'fake-helper', behaviour: 'bait-opened', reason: 'x' }] }), 'blocked');
  assert.equal(verdict({ events: [{ ...e, package: '@a/b@1.0.0' }], allow: [{ ...allow[0], package: '@a/b' }] }), 'clean');
});

test('untested: any required step that did not finish properly', () => {
  for (const status of ['failed', 'timeout', 'not-run', 'no-trace', 'script-not-seen', 'surprise', undefined]) {
    assert.equal(verdict({ steps: [ran, { ...ran, id: 'install', status }] }), 'untested', String(status));
  }
});
test('untested: problems, or nothing ran', () => {
  assert.equal(verdict({ problems: [{ rule: 'lockfile', detail: 'missing' }] }), 'untested');
  assert.equal(verdict({ steps: [] }), 'untested');
  assert.equal(verdict({ steps: [{ ...ran, phase: 'install' }] }), 'untested');
});
test('an optional step may fail, but may not go unwatched', () => {
  const r = run({ steps: [ran, { ...ran, id: 'test', status: 'failed', required: false }] });
  assert.equal(r.verdict, 'clean');
  assert.match(r.notes[0], /test failed/);
  assert.equal(verdict({ steps: [ran, { ...ran, status: 'no-trace', required: false }] }), 'untested');
});

test('breaks, and clean', () => {
  assert.equal(verdict({ broken: ['test passed before and now fails'] }), 'breaks');
  assert.equal(verdict(), 'clean');
});
test('order: blocked, ask, untested, breaks. All findings are kept', () => {
  const all = { events: [ev(), ev({ kind: 'dns', target: 'x.com' })], problems: [{ rule: 'p', detail: 'd' }], broken: ['b'] };
  const r = run(all);
  assert.equal(r.verdict, 'blocked');
  assert.deepEqual(r.findings.map((f) => f.level), ['blocked', 'ask', 'untested', 'breaks']);
  assert.equal(verdict({ ...all, events: [all.events[1]] }), 'ask');
  assert.equal(verdict({ ...all, events: [] }), 'untested');
});

test('a failed import is only a note when the build passed', () => {
  const step = (id, status, extra = {}) => ({ id, status, phase: 'run', package: null, required: true, ...extra });
  const build = (status) => step('build', status, { compat: 'build' });
  const load = (status) => step('import a', status, { importOnly: true, package: 'a' });
  const verdict = (steps, events = []) => judge({ steps, events, registry: [], bait: [] });

  const noted = verdict([build('ok'), load('failed')]);
  assert.equal(noted.verdict, 'clean');
  assert.match(noted.notes.join(), /import a failed in Node/);

  assert.equal(verdict([load('failed')]).verdict, 'untested', 'no build');
  assert.equal(verdict([build('failed'), load('failed')]).verdict, 'untested', 'build failed');
  assert.equal(verdict([step('test', 'ok', { compat: 'test' }), load('failed')]).verdict, 'untested', 'only tests passed');
  for (const s of ['timeout', 'not-run', 'no-trace', 'script-not-seen', 'surprise']) assert.equal(verdict([build('ok'), load(s)]).verdict, 'untested', s);
  assert.equal(verdict([build('ok'), step('start', 'failed')]).verdict, 'untested', 'start is not an import');
  const host = { kind: 'dns', target: 'evil.example', package: 'a', phase: 'run' };
  assert.equal(verdict([build('ok'), load('failed')], [host]).verdict, 'ask', 'what it did before failing still counts');
});
