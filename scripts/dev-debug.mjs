import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';

const envText = await readFile(new URL('../.env.debug', import.meta.url), 'utf8');
const debugEnv = Object.fromEntries(
  envText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      const separator = line.indexOf('=');
      return separator < 0 ? [line, ''] : [line.slice(0, separator).trim(), line.slice(separator + 1).trim()];
    }),
);

if (debugEnv.VITE_WORLD_DEBUG !== '1') {
  throw new Error('.env.debug must set VITE_WORLD_DEBUG=1');
}

const child = spawn(
  process.execPath,
  ['node_modules/next/dist/bin/next', 'dev', '--hostname', '127.0.0.1'],
  { stdio: 'inherit', env: { ...process.env, ...debugEnv } },
);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal));
}
child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exitCode = code ?? 1;
});
