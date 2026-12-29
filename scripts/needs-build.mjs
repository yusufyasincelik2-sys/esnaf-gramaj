// Exits with 1 when dist/ is missing or older than the sources, so Baslat.bat knows to rebuild.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const OUTPUT = 'dist/index.html';
const INPUTS = ['src', 'public', 'index.html', 'vite.config.ts', 'package.json', 'package-lock.json'];

/** Folder times are included because deleting a file only changes its folder. */
function newestChange(path) {
  const stat = statSync(path);
  if (!stat.isDirectory()) return stat.mtimeMs;
  return Math.max(stat.mtimeMs, ...readdirSync(path).map(name => newestChange(join(path, name))));
}

const upToDate =
  existsSync(OUTPUT) && Math.max(...INPUTS.filter(existsSync).map(newestChange)) <= statSync(OUTPUT).mtimeMs;
process.exit(upToDate ? 0 : 1);
