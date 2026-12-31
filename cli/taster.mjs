#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { clean, renderSummary } from '../taster/report.mjs';
import { fingerprint, saveReceipt } from './receipts.mjs';
import { status, update } from './update.mjs';

const HELP = `Usage:
  taster update <package>@<version>   Test an update in a VM through a pull request
  taster status                       Read the result for this branch's pull request
  taster approve                      Allow "npm ci" here without a test. People only
  taster settings                     Print the Claude Code settings for the guard

Options:
  --dry-run   Prepare the update branch, but do not push it
  --json      Print the report as JSON

Exit codes: 0 nothing suspicious found, 1 anything else, 2 Taster could not start.`;

/** Claude Code settings that turn the guard on. If the guard fails, the command is blocked. */
export const settings = (guard) => ({
  hooks: {
    PreToolUse: [{
      matcher: 'Bash|PowerShell|Monitor|Read|Write|Edit|NotebookEdit',
      hooks: [{ type: 'command', command: 'node', args: [guard], timeout: 15, onFailure: 'block' }],
    }],
  },
});

async function approve(cwd) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('only a person can approve, by typing in a terminal');
  if (!fingerprint(cwd)) throw new Error('this folder needs a package.json and a package-lock.json, and no npm-shrinkwrap.json');
  const name = clean(JSON.parse(readFileSync('package.json', 'utf8')).name) || 'this project';
  console.log(`Taster has not tested the packages in ${cwd}.\nApproving lets Claude run "npm ci" here until package.json, package-lock.json or .npmrc changes.`);
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  const typed = await ask.question(`Type the project name (${name}) to approve: `);
  ask.close();
  if (typed.trim() !== name) { console.log('That did not match, so nothing was approved.'); return 1; }
  saveReceipt(cwd, { verdict: 'not-tested', approvedBy: 'human' });
  console.log('Approved.');
  return 0;
}

export async function main(argv) {
  const flags = new Set(argv.filter((a) => a.startsWith('--')));
  const [command, ...rest] = argv.filter((a) => !a.startsWith('--'));
  const unknown = [...flags].find((f) => !['--dry-run', '--json', '--help'].includes(f));
  if (unknown || flags.has('--help') || !['update', 'status', 'approve', 'settings'].includes(command) || rest.length !== (command === 'update' ? 1 : 0)) {
    console.error(HELP);
    return flags.has('--help') && !unknown ? 0 : 2;
  }
  try {
    if (command === 'approve') return await approve(process.cwd());
    if (command === 'settings') {
      console.log(JSON.stringify(settings(fileURLToPath(new URL('../claude/guard.mjs', import.meta.url))), null, 2));
      return 0;
    }
    const result = command === 'update' ? await update({ spec: rest[0], dryRun: flags.has('--dry-run') }) : await status({});
    if (result.dryRun) { console.log(`Prepared ${result.branch}. Nothing was pushed.`); return 0; }
    if (flags.has('--json')) console.log(JSON.stringify(result.report, null, 2));
    else {
      console.log(renderSummary(result.report));
      if (result.prUrl) console.log(`\nPull request: ${result.prUrl}`);
      if (result.file) console.log(`Full report: ${result.file}`);
      if (result.receipt) console.log('Receipt saved, so "npm ci" is allowed for this package-lock.json.');
    }
    return result.report.verdict === 'clean' ? 0 : 1;
  } catch (error) {
    console.error(`Taster could not continue: ${clean(error.message, 500)}`);
    return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2));
