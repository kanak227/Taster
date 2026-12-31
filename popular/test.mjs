// False alarm test for one popular package, in the VM. Records the verdict and never judges it.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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

let from = null, report;
const version = project('/var/tmp/popular/new', 'latest');
if (mode === 'update') {
  from = project('/var/tmp/popular/base', list.updates[name]);
  report = await testUpdate({ base: '/var/tmp/popular/base', next: '/var/tmp/popular/new', deadline });
} else report = await testProject({ target: '/var/tmp/popular/new', deadline });

mkdirSync('out-popular', { recursive: true });
writeFileSync('out-popular/result.json', JSON.stringify({ mode, name, version, from, seconds: Math.round((Date.now() - started) / 1000), report }, null, 2));
console.log(`::sandbox-summary::\n${mode} ${name}@${version}: ${report.verdict}\n::end-sandbox-summary::`);
