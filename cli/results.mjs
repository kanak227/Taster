// Waits for a check, downloads its report and confirms it. All chainctl calls live here.
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const VERDICTS = ['clean', 'blocked', 'ask', 'untested', 'breaks'];
const org = process.env.TASTER_ORG ? ['--parent', process.env.TASTER_ORG] : [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function chainctl(args, timeout = 60_000) {
  try {
    return { ok: true, ...await run('chainctl', ['checks', ...args, ...org], { timeout, maxBuffer: 32 * 1024 * 1024 }) };
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('chainctl is not installed. See https://edu.chainguard.dev/chainguard/chainctl-usage/');
    return { ok: false, stdout: error.stdout ?? '', stderr: error.stderr ?? '' };
  }
}

const json = (text) => { try { return JSON.parse(text); } catch { return null; } };

/** Find the state of the Taster check in "chainctl checks status" output. */
export function tasterState(status, commit) {
  if (!status || status.revision !== commit) return { state: 'waiting' };
  const check = status.checks?.find((c) => c.check === 'taster');
  if (!check) return status.phase === 'DONE' ? { state: 'missing' } : { state: 'waiting' };
  return check.phase === 'DONE' ? { state: 'done', outcome: check.outcome } : { state: 'running' };
}

const untested = (report, detail) => ({
  ...report, verdict: 'untested',
  findings: [{ level: 'untested', rule: 'report-check', package: null, phase: null, detail }, ...(report?.findings ?? [])],
});

/** Reject a report that is malformed or belongs to a different lockfile. */
export function verifyReport(report, lockHash) {
  if (report?.schema !== 1 || !VERDICTS.includes(report.verdict) || !Array.isArray(report.findings) || !Array.isArray(report.notes)) {
    return untested({ schema: 1, notes: [] }, 'the report is missing or cannot be read');
  }
  if (report.verdict === 'clean' && report.findings.length) return untested(report, 'the report contradicts itself');
  if (report.verdict === 'clean' && report.lockHash !== lockHash) return untested(report, 'the report is for a different package-lock.json. Update your branch and test again');
  return report;
}

/** Compare with the network record that Chainguard keeps outside the VM. */
export function crossCheck(report, records) {
  if (report.verdict !== 'clean') return report;
  const egress = records?.find?.((r) => r.check === 'taster')?.egress;
  if (!egress) return untested(report, "Chainguard's network record is not available, so the result could not be confirmed");
  const seen = new Set(report.hosts ?? []);
  const refused = [
    ...(egress.dns ?? []).filter((d) => d.verdict !== 'allow').map((d) => String(d.qname).toLowerCase().replace(/\.$/, '')),
    ...(egress.tcp ?? []).filter((t) => t.verdict !== 'allow').map((t) => String(t.ip)),
  ].filter((h) => !seen.has(h));
  if (!refused.length) return egress.truncated ? { ...report, notes: [...report.notes, "Chainguard's network record was cut short"] } : report;
  return {
    ...report, verdict: 'ask',
    findings: [...new Set(refused)].slice(0, 20).map((h) => ({ level: 'ask', rule: 'unreported-host', package: null, phase: null, detail: `Chainguard refused a connection to ${h} that Taster did not see` })),
  };
}

/** Wait for the Taster check on a pull request, then return its confirmed report. */
export async function waitForReport({ prUrl, commit, lockHash, onWait = () => {}, minutes = 30 }) {
  const end = Date.now() + minutes * 60_000;
  for (;;) {
    const status = json((await chainctl(['status', prUrl, '-o', 'json'])).stdout);
    const now = tasterState(status, commit);
    if (now.state === 'missing') throw new Error('this pull request has no check named "taster". Add it to your Checks config first');
    if (now.state === 'done') break;
    if (Date.now() > end) return untested({ schema: 1, notes: [], findings: [] }, 'the check did not finish in time');
    onWait(now.state);
    await sleep(10_000);
  }
  const dir = mkdtempSync(join(tmpdir(), 'taster-'));
  try {
    // chainctl needs a folder that does not exist yet.
    const got = await chainctl(['outputs', prUrl, '--check', 'taster', '--download', 'report', '--dir', join(dir, 'report')]);
    let report = null;
    if (got.ok) { try { report = json(readFileSync(join(dir, 'report', 'report.json'), 'utf8')); } catch { /* handled below */ } }
    report = verifyReport(report, lockHash);
    if (report.verdict !== 'clean') return report;
    // The network record is written just after the check ends.
    let records = null;
    for (let i = 0; i < 5 && !records?.length; i++) {
      if (i) await sleep(3000);
      records = json((await chainctl(['egress', prUrl, '--check', 'taster', '-o', 'json'])).stdout);
    }
    return crossCheck(report, records);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
