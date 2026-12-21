import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const roots = ['.next/static', '.next/server'];
const markers = ['__WORLD_DEBUG_MARKER__', 'local-world-debug-only', 'src/debug/mountWorldDebug'];
const matches = [];

async function scan(path) {
  let entries;
  try {
    entries = await readdir(path, { withFileTypes: true });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      throw new Error(`Missing production build output: ${path}`);
    }
    throw error;
  }

  await Promise.all(entries.map(async (entry) => {
    const filePath = join(path, entry.name);
    if (entry.isDirectory()) {
      await scan(filePath);
      return;
    }
    const content = await readFile(filePath);
    if (markers.some((marker) => content.includes(Buffer.from(marker)))) matches.push(filePath);
  }));
}

await Promise.all(roots.map(scan));

if (matches.length > 0) {
  console.error(`Debug-only code found in production output:\n${matches.join('\n')}`);
  process.exitCode = 1;
} else {
  console.log('Production output contains no world-debug module markers.');
}
