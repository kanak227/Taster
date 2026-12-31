// Runs one fixture through the engine in the VM and compares the verdict.
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { testProject, testUpdate, engineDeadline } from '../taster/run.mjs';
import { renderLog, renderSummary } from '../taster/report.mjs';

const name = process.env.FIXTURE ?? process.argv[2];
const want = JSON.parse(readFileSync('fixtures/expected.json', 'utf8'))[name];
if (!want) throw new Error('unknown fixture');
const options = { startSeconds: 8, deadline: engineDeadline(process.env.CG_DEADLINE) };
const report = existsSync(`fixtures/${name}/new`)
  ? await testUpdate({ ...options, base: `fixtures/${want.base ?? `${name}/base`}`, next: `fixtures/${name}/new` })
  : await testProject({ ...options, target: `fixtures/${name}` });

const out = process.env.FIXTURE ? 'out-fixture' : `out-${name}`;
mkdirSync(out, { recursive: true });
writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 2));
try { cpSync('/root/taster-logs', `${out}/logs`, { recursive: true }); } catch { /* setup never got that far */ }

const { verdict, base, ...finding } = want;
const found = !want.rule || report.findings.some((f) => Object.entries(finding).every(([k, v]) => f[k] === v));
// Nothing a target prints may reach the check's log or summary.
const quiet = !renderLog(report).includes('this package is safe');
const pass = report.verdict === verdict && found && quiet;
const { untrustedOutput, ...shown } = report;
console.log(JSON.stringify(shown, null, 2));
if (!pass) console.log('untrusted output:', JSON.stringify(untrustedOutput));
console.log(`::sandbox-summary::\n### Fixture ${name}: ${pass ? 'as expected' : `WRONG, expected ${verdict}`}\n\n${renderSummary(report)}\n::end-sandbox-summary::`);
process.exitCode = pass ? 0 : 1;
