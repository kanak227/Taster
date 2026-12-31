import test from 'node:test';
import assert from 'node:assert/strict';
import { checkLock, installScripts, projectSteps, scriptsSeen, stepStatus } from '../taster/plan.mjs';

const lock = (entry, path = 'node_modules/a') => JSON.stringify({ lockfileVersion: 3, packages: { '': {}, [path]: entry } });
const good = { version: '1.0.0', resolved: 'https://registry.npmjs.org/a/-/a-1.0.0.tgz', integrity: 'sha512-x' };
const problems = (entry, path) => checkLock(lock(entry, path), (p) => p === 'a.tgz').length;

test('accepts registry packages, bundled ones and local tarballs', () => {
  assert.equal(problems(good), 0);
  assert.equal(problems({ version: '1.0.0', inBundle: true }), 0);
  assert.equal(problems({ ...good, resolved: 'file:a.tgz' }), 0);
});
test('refuses every other source', () => {
  for (const resolved of ['git+ssh://git@github.com/a/b.git#1', 'https://registry.npmjs.org.evil.example/a.tgz', 'http://registry.npmjs.org/a.tgz', 'file:../a.tgz', 'file:x/../../a.tgz', 'file:/etc/a.tgz', 'file:C:/a.tgz', 'file:missing.tgz', undefined, 5]) {
    assert.equal(problems({ ...good, resolved }), 1, String(resolved));
  }
  assert.equal(problems({ ...good, integrity: undefined }), 1);
  assert.equal(problems({ ...good, link: true }), 1);
  assert.equal(problems(good, 'packages/a'), 1);
});
test('refuses unusable lockfiles', () => {
  for (const t of [null, 'nope', 'null', '{"lockfileVersion":1}', '{"lockfileVersion":3}']) assert.equal(checkLock(t).length, 1);
});

test('finds install scripts, including native builds without one', () => {
  assert.deepEqual(installScripts({ scripts: { postinstall: 'b', preinstall: 'a', test: 'x' } }, false), ['a', 'b']);
  assert.deepEqual(installScripts({}, true), ['node-gyp rebuild']);
  assert.deepEqual(installScripts({ gypfile: false }, true), []);
  assert.deepEqual(installScripts({ scripts: { install: 'x' } }, true), ['x']);
});

const ids = (pkg, opts) => projectSteps(pkg, opts).steps.map((s) => s.id);
test('plans project scripts in order, without running any twice', () => {
  const all = { preinstall: 'a', install: 'b', postinstall: 'c', prepare: 'd', build: 'e', test: 'f', start: 'g' };
  assert.deepEqual(ids({ scripts: all }), ['project install', 'project prepare', 'build', 'test', 'start']);
  assert.deepEqual(ids({ scripts: { preinstall: 'a', postinstall: 'c' } }), ['project preinstall', 'project postinstall']);
});
test('imports dependencies only when there is no start script', () => {
  assert.deepEqual(ids({}, { importable: ['a'] }), ['import a']);
  assert.deepEqual(ids({ scripts: { start: 'x' } }, { importable: ['a'] }), ['start']);
  assert.deepEqual(ids({}, { importable: ['a'], hasServerJs: true }), ['start']);
});
test("npm's placeholder test is not a test", () => {
  assert.deepEqual(ids({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }), []);
});
test("a project's own native build is reported", () => assert.equal(projectSteps({}, { hasGyp: true }).problems.length, 1));

const sh = (script, ok = true) => ({ kind: 'exec', target: '/bin/sh', argv: ['sh', '-c', script], ok });
test('a script counts only if a shell really started it', () => {
  assert.ok(scriptsSeen(['node a.js'], [sh('node a.js')]));
  assert.ok(!scriptsSeen(['node a.js'], [sh('node a.js', false)]));
  assert.ok(!scriptsSeen(['node a.js', 'node b.js'], [sh('node a.js')]));
});
test('step status is ok only with proof', () => {
  const trace = { unparsed: 0, exits: 1, events: [sh('x')] };
  const s = (o) => stepStatus({ longRunning: false, expect: ['x'], code: 0, stopped: false, trace, ...o });
  assert.equal(s(), 'ok');
  assert.equal(s({ code: 1 }), 'failed');
  assert.equal(s({ code: null }), 'failed');
  assert.equal(s({ stopped: true, code: null }), 'timeout');
  assert.equal(s({ stopped: true, code: null, longRunning: true }), 'ok');
  assert.equal(s({ expect: ['y'] }), 'script-not-seen');
  for (const t of [null, { ...trace, unparsed: 1 }, { ...trace, exits: 0 }, { ...trace, events: [] }]) assert.equal(s({ trace: t }), 'no-trace');
});

test('says where a package comes from before it mentions a missing hash', () => {
  const why = (entry) => checkLock(JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/a': entry } }), () => true)[0]?.detail;
  assert.match(why({ resolved: 'git+ssh://git@github.com/a/b.git#abc' }), /npm registry/);
  assert.match(why({ resolved: 'https://registry.npmjs.org/a/-/a-1.0.0.tgz' }), /integrity/);
  assert.match(why({ resolved: 'file:a-1.0.0.tgz' }), /integrity/);
});
