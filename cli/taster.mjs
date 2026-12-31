#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { clean, renderSummary } from '../taster/report.mjs';
import { status, update } from './update.mjs';

const HELP = `Usage:
  taster update <package>@<version>   Test an update in a VM through a pull request
  taster status                       Read the result for this branch's pull request

Options:
  --dry-run   Prepare the update branch, but do not push it
  --json      Print the report as JSON

Exit codes: 0 nothing suspicious found, 1 anything else, 2 Taster could not start.`;

export async function main(argv) {
  const flags = new Set(argv.filter((a) => a.startsWith('--')));
  const [command, ...rest] = argv.filter((a) => !a.startsWith('--'));
  const unknown = [...flags].find((f) => !['--dry-run', '--json', '--help'].includes(f));
  if (unknown || flags.has('--help') || !['update', 'status'].includes(command) || rest.length !== (command === 'update' ? 1 : 0)) {
    console.error(HELP);
    return flags.has('--help') && !unknown ? 0 : 2;
  }
  try {
    const result = command === 'update' ? await update({ spec: rest[0], dryRun: flags.has('--dry-run') }) : await status({});
    if (result.dryRun) { console.log(`Prepared ${result.branch}. Nothing was pushed.`); return 0; }
    if (flags.has('--json')) console.log(JSON.stringify(result.report, null, 2));
    else {
      console.log(renderSummary(result.report));
      if (result.prUrl) console.log(`\nPull request: ${result.prUrl}`);
      if (result.file) console.log(`Full report: ${result.file}`);
    }
    return result.report.verdict === 'clean' ? 0 : 1;
  } catch (error) {
    console.error(`Taster could not continue: ${clean(error.message, 500)}`);
    return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2));
