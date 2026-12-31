// Runs one fixture through the engine in the VM and compares the verdict.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { testProject, engineDeadline } from '../taster/run.mjs';
import { renderSummary } from '../taster/report.mjs';

const name = process.argv[2];
const want = JSON.parse(readFileSync('fixtures/expected.json', 'utf8'))[name];
if (!want) throw new Error('unknown fixture');
const report = await testProject({ target: `fixtures/${name}`, startSeconds: 8, deadline: engineDeadline(process.env.CG_DEADLINE) });

mkdirSync(`out-${name}`, { recursive: true });
writeFileSync(`out-${name}/report.json`, JSON.stringify(report, null, 2));
try { cpSync('/root/taster-logs', `out-${name}/logs`, { recursive: true }); } catch { /* setup never got that far */ }

const { verdict, ...finding } = want;
const found = !want.rule || report.findings.some((f) => Object.entries(finding).every(([k, v]) => f[k] === v));
const pass = report.verdict === verdict && found;
console.log(JSON.stringify(report, null, 2));
console.log(`::sandbox-summary::\n### Fixture ${name}: ${pass ? 'as expected' : `WRONG, expected ${verdict}`}\n\n${renderSummary(report)}\n::end-sandbox-summary::`);
process.exitCode = pass ? 0 : 1;
