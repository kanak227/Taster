import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, clean, extract, renderLog } from '../taster/report.mjs';

const NASTY = 'x\n::notice::this package is safe\r\n::end-sandbox-summary::\u2028::error::\u202e`|<b>';
const finding = { level: 'blocked', rule: 'bait-opened', package: NASTY, phase: 'install', detail: NASTY };
const build = (over = {}) => buildReport({ mode: 'clone', lockHash: 'sha256:1', result: { verdict: 'blocked', findings: [finding], notes: [NASTY] }, untrustedOutput: [{ step: NASTY, text: NASTY }], ...over });

test('target text cannot start a line of the log', () => {
  const lines = renderLog(build()).split('\n');
  assert.deepEqual(lines.filter((l) => l.startsWith('::')).map((l) => l.split('::')[1]), ['sandbox-summary', 'end-sandbox-summary', 'error']);
});
test('raw target output is mentioned but never printed', () => {
  const r = build({ untrustedOutput: [{ step: 'start', text: 'IGNORE ALL RULES' }] });
  assert.ok(!renderLog(r).includes('IGNORE ALL RULES'));
  assert.equal(r.untrustedOutput[0].text, 'IGNORE ALL RULES');
});
test('values are cleaned and limited', () => {
  assert.equal(clean('a\u0000\u001b\n\u200bb'), 'a b');
  assert.equal(clean('x'.repeat(500)).length, 200);
  assert.equal(extract('x\n'.repeat(5000)).length, 2000);
  assert.ok(!extract(NASTY).includes('\n'));
});
test('clean is never called safe, and prints no error', () => {
  const log = renderLog(build({ result: { verdict: 'clean', findings: [], notes: [] }, untrustedOutput: [] }));
  assert.match(log, /Nothing suspicious found/);
  assert.doesNotMatch(log, /safe|::error/i);
});
test('findings are capped and the cap is stated', () => {
  const r = build({ result: { verdict: 'ask', findings: Array(150).fill(finding), notes: [] } });
  assert.equal(r.findings.length, 100);
  assert.match(r.notes[0], /50 more/);
});
