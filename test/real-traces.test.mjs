// Runs the parser and judge on traces saved from real Chainguard VM runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseTrace } from '../taster/trace.mjs';
import { judge } from '../taster/judge.mjs';
import { scriptsSeen } from '../taster/plan.mjs';

const load = (name) => parseTrace(readFileSync(new URL(`./traces/${name}.trace`, import.meta.url), 'utf8'));
const bait = ['.aws/credentials', '.ssh/id_ed25519', '.config/gh/hosts.yml'].map((f) => ({ path: `/home/dev/${f}`, label: `~/${f}` }));
const verdict = (trace, phase) => judge({
  bait, registry: ['registry.npmjs.org'], steps: [{ id: 's', phase: 'run', status: 'ok', required: true }],
  events: trace.events.filter((e) => e.kind !== 'connect').map((e) => ({ ...e, phase, package: 'p@1.0.0' })),
}).verdict;

for (const [name, phase, want] of [['thief-install', 'install', 'blocked'], ['clean-install', 'install', 'clean'], ['clean-start', 'run', 'clean']]) {
  test(`${name}: every line is understood, and the verdict is ${want}`, () => {
    const trace = load(name);
    assert.equal(trace.unparsed, 0);
    assert.ok(trace.exits > 0);
    assert.equal(verdict(trace, phase), want);
  });
}
test('the install script is seen starting', () => {
  for (const name of ['thief-install', 'clean-install']) assert.ok(scriptsSeen(['node setup.js'], load(name).events));
});
