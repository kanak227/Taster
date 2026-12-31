import test from 'node:test';
import assert from 'node:assert/strict';
import { compareBehaviour, compareSteps, testChanges } from '../taster/compare.mjs';
import { judge } from '../taster/judge.mjs';
import { projectSteps } from '../taster/plan.mjs';

const open = (target, ok = true) => ({ kind: 'open', target, ok });
const exec = (target, ok = true) => ({ kind: 'exec', target, argv: [], ok });
const fresh = (next, ...base) => compareBehaviour(base.length ? base : [[], []], next).fresh.map((b) => b.behaviour);

test('new programs and outside files are reported', () => {
  assert.deepEqual(fresh([exec('/usr/bin/curl'), open('/home/dev/.gitconfig'), open('/etc/shadow')]), ['exec:/usr/bin/curl', 'file:~/.gitconfig', 'file:/etc/shadow']);
  assert.deepEqual(fresh([open('/proc/77/environ')]), ['file:/proc/*/environ']);
  assert.deepEqual(fresh([open('/home/dev/.kube/config', false)]), ['file:~/.kube/config']);
});
test('ordinary activity is not reported', () => {
  assert.deepEqual(fresh([
    open('/home/dev/project/index.js'), open('/usr/lib/libc.so'), open('/etc/ssl/cert.pem'), open('/home/dev/.npm/_logs/1.log'),
    open('/proc/self/status'), open('/home/dev/package.json', false), open('/home/dev/node_modules/x/index.js', false), open('/opt/x', false),
    exec('/usr/bin/curl', false), open('pipe:[1]'), open(null),
  ]), []);
});
test('something seen in either run of the current version is not new', () => {
  assert.deepEqual(fresh([exec('/bin/a'), exec('/bin/b'), exec('/bin/c')], [exec('/bin/a')], [exec('/bin/b')]), ['exec:/bin/c']);
});
test('names that change on each run are compared by shape', () => {
  assert.deepEqual(fresh([open('/home/dev/.cache/run-123456')], [open('/home/dev/.cache/run-987654')]), []);
  assert.deepEqual(fresh([open('/tmp/a')], [open('/var/tmp/b')]), []);
});

const step = (id, status, compat) => ({ id, status, compat, phase: 'run', required: true });
test('worked before, fails now: breaks', () => {
  const r = compareSteps([[step('test', 'ok', 'test')], [step('test', 'ok', 'test')]], [step('test', 'failed', 'test')]);
  assert.deepEqual(r.broken, ['test worked before the update and fails now']);
  assert.equal(r.compatibility.test, 'fail');
  assert.equal(judge(r).verdict, 'breaks');
});
test('a start that used to work and now crashes is breaks, not untested', () => {
  const r = compareSteps([[step('start', 'ok')], [step('start', 'ok')]], [step('start', 'failed')]);
  assert.equal(judge(r).verdict, 'breaks');
});
test('already failing or unstable steps are ignored, and that is said', () => {
  const a = compareSteps([[step('test', 'failed', 'test')], [step('test', 'failed', 'test')]], [step('test', 'failed', 'test')]);
  assert.deepEqual([a.broken, a.steps, a.compatibility.test], [[], [], 'already-failing']);
  assert.match(a.notes[0], /already failed/);
  const b = compareSteps([[step('test', 'ok', 'test')], [step('test', 'failed', 'test')]], [step('test', 'failed', 'test')]);
  assert.deepEqual([b.broken, b.compatibility.test], [[], 'unstable']);
});
test('ignoring a step never turns into a pass', () => {
  const r = compareSteps([[step('start', 'failed')], [step('start', 'failed')]], [step('start', 'failed')]);
  assert.equal(judge(r).verdict, 'untested');
});
test('timeouts and unwatched steps stay untested', () => {
  for (const status of ['timeout', 'no-trace', 'script-not-seen', 'not-run']) {
    const r = compareSteps([[step('start', 'ok')], [step('start', 'ok')]], [step('start', status)]);
    assert.equal(judge(r).verdict, 'untested', status);
  }
  const r = compareSteps([[step('start', 'no-trace')], [step('start', 'no-trace')]], [step('start', 'no-trace')]);
  assert.equal(judge(r).verdict, 'untested');
});
test('says when nothing can confirm that the code works', () => {
  assert.match(compareSteps([[], []], [step('start', 'ok')]).notes[0], /Could not confirm/);
});

test('hosts the current version already contacts are notes, but bait never is', () => {
  const known = ['host:api.example.com', 'aws-credentials'];
  const bait = [{ path: '/b', label: '~/b' }];
  const run = (e, over) => judge({ known, bait, steps: [step('start', 'ok')], events: [{ phase: 'run', package: null, ok: true, ...e }], ...over });
  assert.equal(run({ kind: 'dns', target: 'api.example.com' }).verdict, 'clean');
  assert.match(run({ kind: 'dns', target: 'api.example.com' }).notes[0], /Not new/);
  assert.equal(run({ kind: 'dns', target: 'other.example.com' }).verdict, 'ask');
  assert.equal(run({ kind: 'open', target: '/b' }).verdict, 'blocked');
  assert.equal(run({ kind: 'open', target: '/b' }, { awsSdk: true }).verdict, 'blocked');
});

test('finds changed test files, settings and scripts', () => {
  const paths = ['test/a.js', 'src/__tests__/x.js', 'src/a.test.ts', 'b.spec.js', 'test.js', 'jest.config.js', '.mocharc.yml', 'src/__snapshots__/a.snap'];
  assert.deepEqual(testChanges(paths, {}, {}), paths);
  assert.deepEqual(testChanges(['src/index.js', 'src/latest.js', 'contest/a.js', 'package-lock.json', 'testing.md'], {}, {}), []);
  assert.deepEqual(testChanges([], { scripts: { test: 'a' } }, { scripts: { test: 'b', build: 'c' } }), ['the "test" script']);
  assert.deepEqual(testChanges([], { jest: {} }, {}), ['the "jest" settings']);
});

test('type checks are planned only for updates', () => {
  const ids = (pkg, o) => projectSteps(pkg, o).steps.map((s) => s.id);
  assert.deepEqual(ids({ scripts: { typecheck: 'tsc' } }, {}), []);
  assert.deepEqual(ids({ scripts: { typecheck: 'tsc' } }, { typecheck: true }), ['typecheck']);
  assert.deepEqual(ids({}, { typecheck: true, hasTsc: true }), ['typecheck']);
});
