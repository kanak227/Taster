// Gathers every result into one file and one table. Fails if a result is missing.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';

const list = JSON.parse(readFileSync('popular/list.json', 'utf8'));
const results = readdirSync('in-popular').map((d) => JSON.parse(readFileSync(`in-popular/${d}/result.json`, 'utf8')))
  .sort((a, b) => a.mode.localeCompare(b.mode) || a.name.localeCompare(b.name));
const wanted = list.packages.length + Object.keys(list.updates).length;
mkdirSync('out-table', { recursive: true });
writeFileSync('out-table/results.json', JSON.stringify(results, null, 2));
const rows = results.map((r) => `| ${r.mode} | ${r.name} | ${r.from ? `${r.from} to ` : ''}${r.version} | ${r.report.verdict} | ${r.seconds}s | ${r.report.findings.slice(0, 3).map((f) => f.detail).join('; ').replace(/\|/g, '/')} |`);
console.log(['| Mode | Package | Version | Verdict | Time | Why |', '| --- | --- | --- | --- | --- | --- |', ...rows].join('\n'));
const count = Object.groupBy(results, (r) => `${r.mode} ${r.report.verdict}`);
console.log(`::sandbox-summary::\n${results.length} of ${wanted} results. ${Object.entries(count).map(([k, v]) => `${k}: ${v.length}`).join(', ')}\n::end-sandbox-summary::`);
process.exitCode = results.length === wanted ? 0 : 1;
