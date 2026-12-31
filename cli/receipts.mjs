// Records what passed. Kept in the home folder, because a hostile project could ship a fake one.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const receiptsFile = (home = homedir()) => join(home, '.taster', 'receipts.json');

/** Git on Windows may change line endings. In JSON and .npmrc files that changes nothing, so ignore it. */
const hash = (bytes) => `sha256:${createHash('sha256').update(bytes.toString('latin1').replace(/\r\n/g, '\n'), 'latin1').digest('hex')}`;
const hashFile = (path) => {
  try { return hash(readFileSync(path)); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
};

/** What decides which packages an install brings in. Null if the project cannot be installed safely. */
export function fingerprint(dir) {
  const lockHash = hashFile(join(dir, 'package-lock.json')), packageJsonHash = hashFile(join(dir, 'package.json'));
  // npm prefers this file over package-lock.json, and Taster does not test it.
  if (!lockHash || !packageJsonHash || hashFile(join(dir, 'npm-shrinkwrap.json'))) return null;
  // .npmrc can point npm at another registry, so it is part of what was approved.
  return { lockHash, packageJsonHash, npmrcHash: hashFile(join(dir, '.npmrc')) };
}

function load(file) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  const list = JSON.parse(text);
  if (!Array.isArray(list)) throw new Error('receipts.json is damaged');
  return list;
}

const same = (a, b) => ['lockHash', 'packageJsonHash', 'npmrcHash'].every((k) => (a[k] ?? null) === (b[k] ?? null));

export function hasReceipt(dir, file = receiptsFile()) {
  const now = fingerprint(dir);
  return !!now && load(file).some((r) => r?.verdict === 'clean' && same(r, now) || r?.approvedBy === 'human' && same(r, now));
}

export function saveReceipt(dir, { verdict, approvedBy, reportUrl = null }, file = receiptsFile()) {
  const now = fingerprint(dir);
  if (!now) throw new Error('this folder needs a package.json and a package-lock.json, and no npm-shrinkwrap.json');
  if (approvedBy !== 'human' && verdict !== 'clean') throw new Error('only a clean result earns a receipt');
  const list = load(file).filter((r) => !same(r, now));
  list.push({ ...now, verdict, approvedBy, reportUrl, testedAt: new Date().toISOString() });
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.new`, `${JSON.stringify(list.slice(-500), null, 2)}\n`);
  renameSync(`${file}.new`, file);
}
