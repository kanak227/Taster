// False alarm test for one popular package, in the VM. Records the verdict and never judges it.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { engineDeadline, testProject, testUpdate } from '../taster/run.mjs';

const [mode, name] = process.env.POPULAR.split(/:(.*)/s);
const list = JSON.parse(readFileSync('popular/list.json', 'utf8'));
const deadline = engineDeadline(process.env.CG_DEADLINE);
const started = Date.now();

/** A project that only depends on the package. npm runs none of its code here. */
function project(dir, spec) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/package.json`, JSON.stringify({ name: 'popular', version: '1.0.0', private: true, dependencies: { [name]: spec } }));
  execFileSync('npm', ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: dir, stdio: ['ignore', 'ignore', 'inherit'] });
  return JSON.parse(readFileSync(`${dir}/package-lock.json`, 'utf8')).packages[`node_modules/${name}`].version;
}

/** What the raw traces show, read without the engine's parser, so a verdict can be checked against them. */
function evidence(label, dir) {
  const logs = `/root/taster-logs/${label}`;
  if (!existsSync(logs)) return null;
  const steps = readdirSync(logs).filter((f) => f.endsWith('.trace')).sort((a, b) => parseInt(a) - parseInt(b)).map((f) => {
    const lines = readFileSync(`${logs}/${f}`, 'utf8').split('\n');
    const started = lines.filter((l) => /execve(at)?\(/.test(l) && / = 0$/.test(l)).map((l) => /\[(.*?)\]/.exec(l)?.[1].slice(0, 160));
    return { file: f, lines: lines.length, started: [...new Set(started)].slice(0, 12), openedPackage: lines.some((l) => l.includes(`node_modules/${name}/`)) };
  });
  const { packages } = JSON.parse(readFileSync(`${dir}/package-lock.json`, 'utf8'));
  const declared = Object.entries(packages).filter(([, p]) => p.hasInstallScript).map(([path, p]) => `${path.split('node_modules/').pop()}@${p.version}${p.optional ? ' (optional)' : ''}`);
  return { declared, steps };
}

let from = null, report;
const version = project('/var/tmp/popular/new', 'latest');
if (mode === 'update') {
  from = project('/var/tmp/popular/base', list.updates[name]);
  report = await testUpdate({ base: '/var/tmp/popular/base', next: '/var/tmp/popular/new', deadline });
} else report = await testProject({ target: '/var/tmp/popular/new', deadline });

mkdirSync('out-popular', { recursive: true });
writeFileSync('out-popular/result.json', JSON.stringify({ mode, name, version, from, seconds: Math.round((Date.now() - started) / 1000), report,
  evidence: mode === 'update' ? { base: evidence('base-1', '/var/tmp/popular/base'), new: evidence('new', '/var/tmp/popular/new') } : { new: evidence('run', '/var/tmp/popular/new') } }, null, 2));
console.log(`::sandbox-summary::\n${mode} ${name}@${version}: ${report.verdict}\n::end-sandbox-summary::`);
