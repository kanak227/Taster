// Packs the fake packages and rebuilds the lockfiles. Runs none of their code.
// To rebuild only some: npm run fixtures -- <name> <name>
import { exec } from 'node:child_process';
import { copyFileSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const root = dirname(fileURLToPath(import.meta.url));
const npm = (args, cwd) => promisify(exec)(`npm ${args}`, { cwd });
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));

const sources = new Map(readdirSync(join(root, 'packages')).map((dir) => {
  const { name, version } = read(join(root, 'packages', dir, 'package.json'));
  return [`${name}-${version}.tgz`, join(root, 'packages', dir)];
}));

async function build(dir) {
  for (const spec of Object.values(read(join(dir, 'package.json')).dependencies ?? {})) {
    if (!spec.startsWith('file:')) continue;
    const file = spec.slice(5);
    if (!sources.has(file)) throw new Error(`no source for ${file}`);
    await npm(`pack --ignore-scripts --silent "${sources.get(file)}"`, dir);
    if (!existsSync(join(dir, file))) throw new Error(`${file} was not created`);
  }
  // npm writes to this file instead of package-lock.json when it exists, so rebuild it afterwards.
  const shrinkwrap = join(dir, 'npm-shrinkwrap.json'), old = existsSync(shrinkwrap) ? readFileSync(shrinkwrap) : null;
  rmSync(shrinkwrap, { force: true });
  try {
    await npm('install --package-lock-only --ignore-scripts --no-audit --no-fund', dir);
    if (old) copyFileSync(join(dir, 'package-lock.json'), shrinkwrap);
  } catch (error) {
    if (old) writeFileSync(shrinkwrap, old);
    throw error;
  }
  console.log(`built ${dir.slice(root.length + 1)}`);
}

const only = process.argv.slice(2);
const dirs = Object.keys(read(join(root, 'expected.json'))).filter((name) => !only.length || only.includes(name))
  .flatMap((name) => [name, `${name}/base`, `${name}/new`]).map((d) => join(root, d)).filter((d) => existsSync(join(d, 'package.json')));
// Four at a time is quick without overloading the computer.
await Promise.all([0, 1, 2, 3].map(async () => { while (dirs.length) await build(dirs.shift()); }));
