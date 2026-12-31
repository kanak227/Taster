// Runs the real entry point the way "taster clone" will, and checks the exit code and report.
import { spawnSync } from 'node:child_process';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';

const want = JSON.parse(readFileSync('fixtures/expected.json', 'utf8'))['thief-install'];
cpSync('fixtures/thief-install', 'target', { recursive: true });
writeFileSync('job.json', '{ "schema": 1 }\n');
const run = spawnSync('node', ['taster/run.mjs'], { encoding: 'utf8' });
const report = JSON.parse(readFileSync('out-taster/report.json', 'utf8'));
const pass = run.status === 1 && report.verdict === want.verdict && run.stdout.includes('::error::Taster blocked: fake-helper@1.0.2');
console.log(`exit ${run.status}, verdict ${report.verdict}`);
if (!pass) console.log(JSON.stringify({ report, stderr: run.stderr.slice(-2000) }, null, 2));
console.log(`::sandbox-summary::\nEntry point: ${pass ? 'as expected' : 'WRONG'}\n::end-sandbox-summary::`);
process.exitCode = pass ? 0 : 1;
