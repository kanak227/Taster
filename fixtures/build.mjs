// Packs the fake packages and rebuilds the lockfiles. Runs none of their code.
import { execSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const npm = (args, cwd) => execSync(`npm ${args}`, { cwd, stdio: ['ignore', 'ignore', 'inherit'] });

for (const name of Object.keys(JSON.parse(readFileSync(join(root, 'expected.json'), 'utf8')))) {
  const dir = join(root, name);
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  for (const [dep, spec] of Object.entries(pkg.dependencies ?? {})) {
    if (!spec.startsWith('file:')) continue;
    const source = readdirSync(join(root, 'packages')).find((p) => p === dep);
    if (!source) throw new Error(`no source for ${dep}`);
    npm(`pack --ignore-scripts --silent "${join(root, 'packages', source)}"`, dir);
    if (!existsSync(join(dir, spec.slice(5)))) throw new Error(`${dep} did not produce ${spec.slice(5)}`);
  }
  npm('install --package-lock-only --ignore-scripts --no-audit --no-fund', dir);
  console.log(`built ${name}`);
}
