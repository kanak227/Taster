// Runs git, gh and npm. Arguments are always a list, never a shell string.
import { spawnSync } from 'node:child_process';

export function runner(cwd, env = {}) {
  const call = (cmd, args, options = {}) => {
    const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, env: { ...process.env, ...env }, ...options });
    if (r.error?.code === 'ENOENT') throw new Error(`${cmd} is not installed`);
    return { ok: r.status === 0, out: options.encoding === 'buffer' ? r.stdout : (r.stdout ?? '').trim(), err: String(r.stderr ?? '').trim() };
  };
  const need = (cmd, why, args, options) => {
    const r = call(cmd, args, options);
    if (!r.ok) throw new Error(`${why}${r.err ? `: ${r.err.split('\n').find((l) => /fatal|error|remote:/i.test(l)) ?? r.err.split('\n')[0]}` : ''}`);
    return r.out;
  };
  return {
    git: (...a) => call('git', a), needGit: (why, ...a) => need('git', why, a),
    gitBytes: (...a) => call('git', a, { encoding: 'buffer' }),
    gh: (...a) => call('gh', a), needGh: (why, ...a) => need('gh', why, a),
  };
}
