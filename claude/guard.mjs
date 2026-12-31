#!/usr/bin/env node
// Claude Code PreToolUse hook. Blocks package installs that Taster has not passed.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { hasReceipt } from '../cli/receipts.mjs';
import { split } from './shell.mjs';

const set = (text) => new Set(text.split(' '));
const INSTALL = set('install i in ins inst insta instal isnt isnta isntal isntall add install-test it update up upgrade udpate dedupe ddp find-dupes link ln');
const NEEDS_RECEIPT = set('ci clean-install ic install-clean isntall-clean install-ci-test cit clean-install-test sit uninstall unlink remove rm r un prune rebuild rb');
const RUNS_PACKAGE = set('exec x');
const CREATES = set('init create innosetup');
const SAFE = set('access adduser approve-scripts audit bugs cache completion config c get set deprecate diff dist-tag docs doctor edit explain explore fund help help-search hook home install-scripts issues la list ll login logout ls org outdated owner pack ping pkg prefix profile publish query repo restart root run run-script rum urn sbom search s se find shrinkwrap star stars start stop team test t tst token trust undeprecate unpublish unstar version view v info show whoami why');
const VALUE_FLAGS = set('--prefix -C --workspace -w --loglevel --registry --cache --userconfig --globalconfig --script-shell --tag --omit --include --before --otp --cpu --os --libc');
const OTHER_MANAGERS = {
  pnpm: set('install i add update up upgrade dlx create import link ln fetch rebuild rb install-test it ci exec'),
  yarn: set('install add up upgrade upgrade-interactive dlx create link global import set'),
  bun: set('install i add a update x create c link ci pm'),
};
const SHELLS = set('bash sh zsh dash ksh');
const POWERSHELLS = set('powershell pwsh');
const PREFIXES = set('sudo doas env time nohup command exec builtin nice ionice stdbuf winpty corepack start xargs then do else elif if while until ! & . source cross-env call timeout');
const SHOWS_TEXT = set('echo printf git gh grep rg egrep ag findstr sls select-string cat head tail less write-output write-host write-error man which where get-command type ls dir get-childitem chainctl');
const CHANGES_FOLDER = set('cd chdir pushd set-location sl push-location');
const LOOKS_LIKE_INSTALL = /\b(npm|npx|pnpm|pnpx|yarn|bun|bunx)(\.cmd|\.exe|-cli\.js)?\b[\s'",[\]]+([\w-]+[\s'",[\]]+)*?(install|i|ci|add|update|up|exec|x|dlx|create|upgrade)\b/i;
const HAS_MANAGER = /\b(npm|npx|pnpm|pnpx|yarn|bun|bunx)\b/i;

const program = (word) => word.replace(/\\/g, '/').split('/').pop().toLowerCase().replace(/\.(cmd|exe|ps1|bat)$/, '');
const slashes = (text) => text.replace(/[\\/]+/g, '/').toLowerCase();

const RECEIPT_HELP = 'If the project is yours and its packages were never tested, ask the developer to run "taster approve" in their own terminal.';
const why = {
  install: 'Taster has not tested this install. To add or update a package, run "taster update <package>@<version>". For a project the developer did not write, use "taster clone <repo-url>".',
  receipt: `Taster has no matching receipt for this package-lock.json. Test the change with "taster update <package>@<version>" first. ${RECEIPT_HELP}`,
  exec: 'This would download and run a package that is not installed in this project. Test it with "taster update <package>@<version>" first.',
  other: 'Taster supports npm only. Do not use another package manager to get around it.',
  approve: 'Only a person may approve a project. Ask the developer to run "taster approve" in their own terminal.',
  private: 'This touches Taster\'s quarantine or receipts, which are off limits. Do not read, run or edit anything there.',
  unclear: 'This looks like a package install, but Taster cannot tell what it would do. Run the install as a simple command on its own.',
};

/** The npm subcommand and its options, found without guessing about unknown flags. */
function readNpm(args) {
  const words = [], flags = new Map();
  let prefix = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') { words.push(...args.slice(i + 1)); break; }
    if (!a.startsWith('-') || a === '-') { words.push(a); continue; }
    const eq = a.indexOf('=');
    const name = eq > 0 ? a.slice(0, eq) : a;
    const value = eq > 0 ? a.slice(eq + 1) : VALUE_FLAGS.has(a) ? args[++i] : ['true', 'false'].includes(args[i + 1]) ? args[++i] : 'true';
    flags.set(name, value);
    if (name === '--prefix' || name === '-C') prefix = value ?? null;
  }
  return { sub: words[0]?.toLowerCase(), rest: words.slice(1), flags, prefix, on: (f) => flags.has(f) && flags.get(f) !== 'false' };
}

/** env: { home, isFolder(path), receipt(dir), installed(dir, name), windows } */
export function decide({ tool, command, cwd, file }, env) {
  const isPrivate = (text) => /\.taster\/+(quarantine|receipts)/.test(slashes(text));
  if (file !== undefined) {
    const path = slashes(file);
    const inside = (dir) => path === dir || path.startsWith(`${dir}/`);
    const root = slashes(join(env.home, '.taster'));
    const writing = tool !== 'Read';
    return (writing ? inside(root) : inside(`${root}/quarantine`)) || (writing && isPrivate(path)) ? why.private : null;
  }
  if (typeof command !== 'string') return why.unclear;
  if (isPrivate(command) || isPrivate(`${cwd}/`)) return why.private;

  // Every folder the command could be in. An install must be allowed in all of them.
  let folders = [cwd];
  const place = (from, to) => {
    if (from === null || !to || /[$%*?`]/.test(to) || to === '-') return null;
    const path = to === '~' || /^~[\\/]/.test(to) ? join(env.home, to.slice(1))
      : env.windows && /^\/[a-z](\/|$)/i.test(to) ? `${to[1]}:/${to.slice(3)}` : to;
    return resolve(from, path);
  };
  const receiptsIn = (dirs) => dirs.length > 0 && dirs.every((d) => d !== null && env.receipt(d));

  const npx = (args, dirs) => {
    const npm = readNpm(args);
    if (npm.on('--no') || npm.on('--no-install')) return null;
    const risky = ['-p', '--package', '-c', '--call'].some((f) => npm.flags.has(f)) || args.some((a) => /^(--package|--call)=/.test(a));
    if (!npm.sub) return risky ? why.exec : null;
    if (/^taster$/.test(npm.sub)) return npm.rest[0] === 'approve' ? why.approve : null;
    const plain = /^(@[\w.-]+\/)?[\w.-]+$/.test(npm.sub);
    return !risky && plain && dirs.every((d) => d !== null && env.installed(d, npm.sub.split('/').pop())) ? null : why.exec;
  };

  const npmCommand = (args) => {
    const npm = readNpm(args);
    const dirs = npm.flags.has('--prefix') || npm.flags.has('-C') ? folders.map((f) => place(f, npm.prefix)) : folders;
    const { sub } = npm;
    if (!sub) return null;
    const global = npm.on('-g') || npm.on('--global') || npm.flags.get('--location') === 'global';
    if (NEEDS_RECEIPT.has(sub)) return !global && receiptsIn(dirs) ? null : global ? why.install : why.receipt;
    if (sub === 'audit') return npm.rest.includes('fix') && !(npm.on('--package-lock-only') && npm.on('--ignore-scripts')) ? why.install : null;
    if (RUNS_PACKAGE.has(sub)) return npx(args.filter((_, n) => n !== args.findIndex((a) => a.toLowerCase() === sub)), dirs);
    if (CREATES.has(sub)) return npm.rest.length ? why.exec : null;
    if (SAFE.has(sub)) return null;
    // npm also accepts shortened commands, so anything unknown is treated as an install.
    if (INSTALL.has(sub) && !global && npm.on('--package-lock-only') && npm.on('--ignore-scripts')) return null;
    return why.install;
  };

  const one = (words, powershell, depth, piped) => {
    let w = [...words];
    // Step over words that only introduce the real command.
    for (let guard = 0; guard < 50 && w.length; guard++) {
      const p = program(w[0]);
      if (/^[A-Za-z_]\w*=/.test(w[0])) { w.shift(); continue; }
      if (!PREFIXES.has(p)) break;
      w.shift();
      while (w.length && (/^-/.test(w[0]) || /^[A-Za-z_]\w*=/.test(w[0]) || (['timeout', 'nice', 'xargs'].includes(p) && /^\d/.test(w[0])))) w.shift();
    }
    if (!w.length) return null;
    const name = program(w[0]), args = w.slice(1);
    const text = args.join(' ');

    if (name === 'npm' || (name === 'node' && /(^|[\\/])npm-cli\.js$/i.test(args[0] ?? ''))) return npmCommand(name === 'npm' ? args : args.slice(1));
    if (name === 'npx' || (name === 'node' && /(^|[\\/])npx-cli\.js$/i.test(args[0] ?? ''))) return npx(name === 'npx' ? args : args.slice(1), folders);
    if (['bunx', 'pnpx'].includes(name)) return why.other;
    if (OTHER_MANAGERS[name === 'yarnpkg' ? 'yarn' : name]) {
      const list = OTHER_MANAGERS[name === 'yarnpkg' ? 'yarn' : name];
      const positional = args.filter((a) => !a.startsWith('-')).map((a) => a.toLowerCase());
      if (!positional.length) return name.startsWith('yarn') && !args.some((a) => /^(-v|--version|-h|--help)$/.test(a)) ? why.other : null;
      return list.has(positional[0]) || (/^-/.test(args[0]) && positional.some((p) => list.has(p))) ? why.other : null;
    }
    if (name === 'taster' || (name === 'node' && /(^|[\\/])taster\.mjs$/i.test(args[0] ?? ''))) return args.includes('approve') ? why.approve : null;

    if (SHELLS.has(name) || POWERSHELLS.has(name) || name === 'cmd') {
      if (POWERSHELLS.has(name) && args.some((a) => /^-e(nc|ncodedcommand|c)?$/i.test(a))) return why.unclear;
      const at = args.findIndex((a) => (name === 'cmd' ? /^\/[ck]/i : POWERSHELLS.has(name) ? /^-c(ommand)?$/i : /^-[a-z]*c$/).test(a));
      if (at >= 0) {
        const glued = name === 'cmd' ? args[at].slice(2) : '';
        const inner = SHELLS.has(name) ? args[at + 1] ?? '' : [glued, ...args.slice(at + 1)].join(' ');
        return all(name === 'cmd' ? inner.replace(/\^/g, '').replace(/&(?!&)/g, ';') : inner, POWERSHELLS.has(name) || name === 'cmd', depth + 1);
      }
      if (POWERSHELLS.has(name) && args.length && !args.some((a) => /^-f(ile)?$/i.test(a))) return all(args.filter((a) => !a.startsWith('-')).join(' '), true, depth + 1);
      return piped && HAS_MANAGER.test(command) ? why.unclear : null;
    }
    if (['eval', 'iex', 'invoke-expression'].includes(name)) return !args.length && HAS_MANAGER.test(command) ? why.unclear : all(text, powershell, depth + 1);
    if (['start-process', 'saps', 'start-job', 'invoke-command', 'icm'].includes(name)) return all(args.filter((a) => !/^-[a-z]+$/i.test(a) || a.length < 4).join(' '), powershell, depth + 1);
    if (name === 'wsl') return all(args.filter((a, i) => !(i === 0 && a.startsWith('-'))).join(' '), false, depth + 1);
    if (CHANGES_FOLDER.has(name)) return null; // handled by the caller
    if (SHOWS_TEXT.has(name)) return null;
    // A command held in a variable cannot be read, so look at its arguments.
    if (/^[$%]/.test(w[0]) && args.some((a) => INSTALL.has(a) || NEEDS_RECEIPT.has(a))) return why.unclear;
    return LOOKS_LIKE_INSTALL.test(w.join(' ')) ? why.unclear : null;
  };

  const all = (input, powershell, depth) => {
    if (depth > 6) return why.unclear;
    const { commands, nested, sure } = split(input, powershell);
    if (!sure && HAS_MANAGER.test(input.replace(/['"`\\^]/g, ''))) return why.unclear;
    // Groups, pipes and background jobs can run in a folder of their own.
    const simple = commands.every((c) => ['', '&&', ';', '\n'].includes(c.before));
    for (const { words, before } of commands) {
      const problem = one(words, powershell, depth, before.includes('|') || input.includes('<<<'));
      if (problem) return problem;
      const name = program(words[0]);
      if (['popd', 'pop-location'].includes(name)) folders = [...folders, null];
      if (CHANGES_FOLDER.has(name)) {
        const to = words.slice(1).find((a) => !/^-./.test(a) && !/^\/d$/i.test(a)) ?? '~';
        const next = folders.map((f) => place(f, to));
        if (next.some((d) => d !== null && isPrivate(`${d}/`))) return why.private;
        const certain = simple && next.every((d) => d !== null && env.isFolder(d));
        folders = certain ? next : [...new Set([...folders, ...next])];
      }
    }
    for (const text of nested) { const problem = all(text, powershell, depth + 1); if (problem) return problem; }
    return null;
  };
  return all(command, tool === 'PowerShell', 0);
}

export const realEnv = {
  home: homedir(),
  windows: process.platform === 'win32',
  isFolder: (path) => { try { return statSync(path).isDirectory(); } catch { return false; } },
  receipt: (dir) => hasReceipt(dir),
  installed: (dir, name) => {
    for (let at = dir; ; at = dirname(at)) {
      if (['', '.cmd'].some((end) => existsSync(join(at, 'node_modules', '.bin', name + end)))) return true;
      if (dirname(at) === at) return false;
    }
  },
};

function main() {
  let reason;
  try {
    const input = JSON.parse(readFileSync(0, 'utf8'));
    const { file_path: file, notebook_path: notebook, command } = input.tool_input ?? {};
    const target = file ?? notebook;
    reason = decide({ tool: input.tool_name, command, cwd: input.cwd, ...(target === undefined ? {} : { file: target }) }, realEnv);
  } catch (error) {
    // If the guard cannot decide, it blocks.
    reason = `The Taster guard could not check this command (${error.message}). Ask the developer to look at it.`;
  }
  if (reason) { console.error(`Blocked by Taster. ${reason}`); process.exitCode = 2; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
