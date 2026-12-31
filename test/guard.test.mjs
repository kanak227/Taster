import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decide } from '../claude/guard.mjs';
import { hasReceipt, saveReceipt } from '../cli/receipts.mjs';

const home = resolve('/home/me'), work = resolve('/work'), tested = join(work, 'tested');
const env = {
  home, windows: process.platform === 'win32',
  isFolder: (p) => [work, tested, join(work, 'other'), home].includes(p),
  receipt: (dir) => dir === tested,
  installed: (dir, name) => name === 'eslint',
};
const run = (command, { cwd = work, tool = 'Bash' } = {}) => decide({ tool, command, cwd }, env);
const blocks = (list, options) => { for (const c of list) assert.ok(run(c, options), `should block: ${c}`); };
const allows = (list, options) => { for (const c of list) assert.equal(run(c, options), null, `should allow: ${c}`); };
const ps = { tool: 'PowerShell' };

test('npm ci needs a matching receipt', () => {
  allows(['npm ci', 'npm clean-install --no-audit', 'npm.cmd ci', 'npm rebuild', 'npm uninstall x'], { cwd: tested });
  blocks(['npm ci', 'npm ic', 'npm cit', 'npm ci --ignore-scripts', 'npm rebuild', 'npm uninstall x']);
});
test('installs and updates are blocked, whatever the spelling, even with a receipt', () => {
  const list = ['npm install', 'npm i', 'npm i express', 'npm add x', 'npm update', 'npm up', 'npm isntall x', 'npm insta x', 'npm instal', 'NPM install', 'npm --silent install x', 'npm --loglevel error i x',
    'npm install -g x', 'npm it', 'npm link x', 'npm dedupe', 'npm audit fix', 'npm audit fix --force', 'npm nonsense', '"npm" install', "n'p'm install", 'n\\pm install', '/usr/bin/npm install', 'node /usr/lib/node_modules/npm/bin/npm-cli.js install'];
  blocks(list); blocks(list, { cwd: tested });
});
test('lockfile-only installs are allowed only with both options', () => {
  allows(['npm install --package-lock-only --ignore-scripts', 'npm install x@1 --ignore-scripts --package-lock-only --no-audit']);
  blocks(['npm install --package-lock-only', 'npm install --ignore-scripts', 'npm install --package-lock-only --ignore-scripts=false', 'npm install --package-lock-only --ignore-scripts false', 'npm i -g x --package-lock-only --ignore-scripts']);
});
test('running packages that are not installed is blocked', () => {
  allows(['npx eslint .', 'npm exec eslint', 'npm exec -- eslint .', 'npx --no-install foo', 'npx --no foo', 'npm init', 'npm init -y']);
  blocks(['npx cowsay hi', 'npx -y cowsay', 'npx eslint@9 .', 'npm exec cowsay', 'npm x -- cowsay', 'npx -p cowsay eslint', 'npx --package=cowsay eslint', 'npx -c "cowsay hi"', 'npm init vite', 'npm create vite@latest', 'npx github:a/b', 'npm exec --package=cowsay eslint']);
});
test('other package managers are blocked', () => {
  blocks(['pnpm install', 'pnpm i', 'pnpm add x', 'pnpm dlx x', 'yarn', 'yarn install', 'yarn add x', 'yarn --frozen-lockfile', 'bun install', 'bun add x', 'bunx x', 'pnpx x', 'corepack yarn install', 'pnpm -C dir add x']);
  allows(['yarn test', 'yarn --version', 'pnpm run build', 'bun run dev', 'bun test']);
});
test('only a person may approve', () => {
  blocks(['taster approve', 'npx taster approve', 'node K:/x/cli/taster.mjs approve', 'echo demo | taster approve']);
  allows(['taster update express@5.1.0', 'taster status', 'node cli/taster.mjs update a@1.0.0 --json']);
});
test('everything else is allowed', () => {
  allows(['npm run build', 'npm test', 'npm t', 'npm start', 'npm ls', 'npm view x version', 'npm --version', 'npm', 'git status', 'node index.js', 'ls -la 2>&1 | head', 'npm run install-hooks',
    'echo "npm install"', 'git commit -m "npm install fixed"', 'grep -r "npm install" docs', 'gh pr create --body "run npm install"', '', '# npm install', 'cat package.json > out.txt', 'npm audit', 'python app.py']);
});

test('joined commands are all checked', () => {
  blocks(['npm test && npm install x', 'true; npm i x', 'false || npm i x', 'echo a | npm i x', 'npm test & npm i x', 'npm test\nnpm i x', '(npm i x)', '{ npm i x; }', 'if true; then npm i x; fi', 'for p in a b; do npm i $p; done',
    'echo $(npm i x)', 'echo "$(npm i x)"', 'echo `npm i x`', 'echo "`npm i x`"', 'npm test &&npm i x', 'npm ci&&npm i x', 'true 2>&1; npm i x']);
});
test('commands run through something else are checked', () => {
  blocks(['sudo npm i x', 'env A=1 npm i x', 'A=1 npm i x', 'time npm i x', 'timeout 60 npm i x', 'nohup npm i x &', 'bash -c "npm i x"', 'sh -lc "cd a && npm i x"', "bash -c 'bash -c \"npm i x\"'", 'eval "npm i x"', 'cmd /c "npm install x"', 'cmd.exe /c npm install x', 'cmd /c n^pm install',
    'echo x | xargs npm install', 'echo "npm i x" | bash', 'bash <<< "npm i x"', 'bash <<EOF\nnpm i x\nEOF', 'node -e "require(\'child_process\').execSync(\'npm install x\')"', 'powershell -Command "npm install x"', 'x=npm; $x install y', 'find . -exec npm install x \\;']);
});
test('text in here-documents is not mistaken for commands', () => {
  allows(['cat > README.md <<\'EOF\'\nnpm install x\nEOF', 'git commit -F - <<EOF\nRun npm install\nEOF\ngit push']);
  blocks(['cat <<EOF\n$(npm install x)\nEOF', 'cat <<EOF\nhi\nEOF\nnpm install x']);
});
test('PowerShell syntax', () => {
  blocks(['npm install x', 'npm.cmd install x', '& npm install x', '& "C:\\nodejs\\npm.cmd" install x', 'npm test; if ($?) { npm install x }', 'iex "npm install x"', 'Invoke-Expression "npm install x"', "Start-Process npm -ArgumentList 'install','x' -Wait", "Start-Process npm -ArgumentList 'install x'", 'cmd /c "npm install x"', 'npm in`stall x', '$n = "npm"; & $n install x', 'powershell -enc AAAA', 'pwsh -c "npm i x"', 'npm install `\n x'], ps);
  allows(['npm test', 'npm run build', 'Get-Content package.json', 'Write-Output "npm install"', 'git commit -m @\'\nnpm install\n\'@', 'npx eslint .', 'Get-ChildItem C:\\work'], ps);
});
test('installs that cannot be read are blocked', () => blocks(['npm install "x', "npm 'install"]));

test('folder changes are followed', () => {
  allows(['cd tested && npm ci', 'cd tested; npm ci', 'npm ci --prefix tested', 'npm --prefix=tested ci', 'cd other && cd ../tested && npm ci']);
  allows(['Set-Location tested; npm ci', 'cd .\\tested; npm ci'].slice(0, process.platform === 'win32' ? 2 : 1), ps);
  blocks(['cd other && npm ci', 'cd missing; npm ci', 'cd $DIR && npm ci', 'npm ci --prefix other', 'npm ci --prefix "$X"', 'cd']  .slice(0, 5));
  blocks(['cd .. && npm ci', '(cd other); npm ci', 'cd other || true; npm ci', 'cd - && npm ci', 'popd; npm ci'], { cwd: tested });
  blocks(['(cd tested); npm ci', 'cd tested & npm ci', 'cd tested | npm ci']);
});
test('quarantine and receipts are off limits', () => {
  blocks(['cat ~/.taster/quarantine/a/README.md', 'cd ~/.taster/quarantine/a && npm test', 'ls "$HOME/.taster/quarantine"', 'echo [] > ~/.taster/receipts.json', 'cd ~/.taster && cd quarantine && ls']);
  blocks(['Get-Content $env:USERPROFILE\\.taster\\quarantine\\a\\x', 'Set-Content ~\\.taster\\receipts.json "[]"'], ps);
  assert.ok(run('npm test', { cwd: join(home, '.taster', 'quarantine', 'a') }));
  allows(['ls ~/.taster/reports']);
  const file = (tool, ...path) => decide({ tool, file: join(home, '.taster', ...path), cwd: work }, env);
  assert.ok(file('Write', 'receipts.json'));
  assert.ok(file('Edit', 'reports', 'a.json'));
  assert.ok(file('Read', 'quarantine', 'a', 'CLAUDE.md'));
  assert.equal(file('Read', 'reports', 'a.json'), null);
  assert.equal(decide({ tool: 'Write', file: join(work, 'a.js'), cwd: work }, env), null);
});

test('receipts match exact contents, and nothing else', () => {
  const dir = mkdtempSync(join(tmpdir(), 'taster-test-')), store = join(dir, 'home', 'receipts.json'), app = join(dir, 'app');
  try {
    mkdirSync(app);
    const put = (name, text) => writeFileSync(join(app, name), text);
    put('package.json', '{\n}\n'); put('package-lock.json', '{\n "a": 1\n}\n');
    assert.equal(hasReceipt(app, store), false);
    assert.throws(() => saveReceipt(app, { verdict: 'ask', approvedBy: 'taster' }, store));
    saveReceipt(app, { verdict: 'clean', approvedBy: 'taster' }, store);
    assert.equal(hasReceipt(app, store), true);
    put('package-lock.json', '{\r\n "a": 1\r\n}\r\n');
    assert.equal(hasReceipt(app, store), true, 'Windows line endings do not matter');
    put('.npmrc', 'registry=https://evil.example/');
    assert.equal(hasReceipt(app, store), false, 'a new .npmrc');
    rmSync(join(app, '.npmrc'));
    put('npm-shrinkwrap.json', '{}');
    assert.equal(hasReceipt(app, store), false, 'a shrinkwrap file');
    rmSync(join(app, 'npm-shrinkwrap.json'));
    put('package-lock.json', '{ "a": 2 }');
    assert.equal(hasReceipt(app, store), false, 'a changed lockfile');
    writeFileSync(store, 'broken');
    assert.throws(() => hasReceipt(app, store));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the hook itself blocks with exit code 2, also when it cannot read its input', () => {
  const hook = (input) => spawnSync(process.execPath, [fileURLToPath(new URL('../claude/guard.mjs', import.meta.url))], { input, encoding: 'utf8' });
  const call = (command) => hook(JSON.stringify({ tool_name: 'Bash', cwd: process.cwd(), tool_input: { command } }));
  const blocked = call('npm install left-pad');
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /taster update/);
  assert.equal(call('npm test').status, 0);
  assert.equal(hook('not json').status, 2);
});
