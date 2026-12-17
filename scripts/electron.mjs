// Helpers to locate (and if needed, download) the Electron binary.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';

const require = createRequire(import.meta.url);

/** What Electron's own install.js writes to path.txt: the executable inside dist/. */
const EXECUTABLES = { win32: 'electron.exe', darwin: 'Electron.app/Contents/MacOS/Electron' };

/**
 * Unpacks a zip into `dir`, keeping file modes and symlinks. Electron's own installer
 * (extract-zip -> yauzl -> fd-slicer) can stop partway on newer Node versions without any
 * error: fd-slicer marks its read stream `destroyed` at end of file, which Node (26 at least)
 * treats as a destroyed stream, so the buffered tail and the 'end' event never come.
 */
function unzip(zipPath, dir) {
  const zip = readFileSync(zipPath);
  let end = zip.length - 22; // end of central directory record: 22 bytes plus an optional comment
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error(`${zipPath} is not a zip file`);
  let entry = zip.readUInt32LE(end + 16);
  for (let i = zip.readUInt16LE(end + 10); i > 0; i--) {
    const method = zip.readUInt16LE(entry + 10);
    const size = zip.readUInt32LE(entry + 20);
    const nameLength = zip.readUInt16LE(entry + 28);
    const mode = zip.readUInt32LE(entry + 38) >>> 16;
    const local = zip.readUInt32LE(entry + 42);
    const name = zip.toString('utf8', entry + 46, entry + 46 + nameLength);
    entry += 46 + nameLength + zip.readUInt16LE(entry + 30) + zip.readUInt16LE(entry + 32);

    const target = path.join(dir, name);
    if (name.endsWith('/')) {
      mkdirSync(target, { recursive: true });
      continue;
    }
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const raw = zip.subarray(start, start + size);
    const data = method === 8 ? inflateRawSync(raw) : method === 0 ? raw : null;
    if (!data) throw new Error(`${name}: unsupported zip compression method ${method}`);
    mkdirSync(path.dirname(target), { recursive: true });
    if ((mode & 0o170000) === 0o120000) symlinkSync(data.toString(), target);
    else {
      writeFileSync(target, data);
      if (mode) chmodSync(target, mode & 0o777);
    }
  }
}

/** Does what Electron's install.js does (download into its cache, unpack into dist/, write path.txt), minus its unzip. */
async function installFromCache(pkgDir) {
  const { downloadArtifact } = createRequire(path.join(pkgDir, 'install.js'))('@electron/get');
  const { version } = require('electron/package.json');
  const zip = await downloadArtifact({
    version,
    artifactName: 'electron',
    cacheRoot: process.env.electron_config_cache,
    checksums: require('electron/checksums.json'),
    platform: process.env.npm_config_platform || process.platform,
    arch: process.env.npm_config_arch || process.arch,
  });
  const dist = path.join(pkgDir, 'dist');
  rmSync(dist, { recursive: true, force: true });
  unzip(zip, dist);
  writeFileSync(path.join(pkgDir, 'path.txt'), EXECUTABLES[process.platform] ?? 'electron');
}

/**
 * Returns the path of the Electron executable. Newer npm versions skip
 * Electron's postinstall (which downloads the binary) unless scripts are
 * approved, so run that download ourselves the first time.
 */
export async function electronBinary() {
  const pkgDir = path.dirname(require.resolve('electron/package.json'));
  const pathFile = path.join(pkgDir, 'path.txt');
  const binaryReady = () => existsSync(pathFile) && existsSync(require('electron'));
  if (!binaryReady()) {
    console.log('Downloading Electron (first run only)…');
    spawnSync(process.execPath, [path.join(pkgDir, 'install.js')], { stdio: 'inherit' });
    if (!binaryReady()) {
      console.log("Electron's installer did not finish; unpacking its download ourselves…");
      try {
        await installFromCache(pkgDir);
      } catch (err) {
        throw new Error(`Could not install Electron (${err.message}). Check your connection and try again.`);
      }
      if (!binaryReady()) throw new Error('Could not install Electron: its executable is missing after unpacking.');
    }
  }
  return require('electron');
}

/** Kills a child and everything it started (on Windows, npm spawns tools as grandchildren). */
export function killTree(child) {
  if (!child || child.exitCode !== null || !child.pid) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill();
}
