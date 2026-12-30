// @ts-check
/**
 * Running on the graphics card when the installed driver is newer than the one loaded.
 *
 * Updating the NVIDIA driver replaces its libraries at once, but the kernel keeps the old module
 * until the computer is restarted. Until then every program that uses the card fails with
 * "Driver/library version mismatch", and a voice model that needs the card cannot run.
 *
 * Flatpak keeps its own copy of the driver's libraries, one per driver version, and usually keeps
 * the previous one. When the loaded module has no matching libraries installed but Flatpak has
 * them, the programs Rhapsode starts are given those through LD_LIBRARY_PATH. Nothing installed
 * is changed, and after a restart the versions match again and this does nothing.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { CACHE_DIR, HOME } from './config.js';

/** The libraries a compute or encoding program loads. The rest of Flatpak's folder is not used. */
const LIBRARIES = [/^libcuda\.so\.1$/, /^libcudadebugger\.so\.1$/, /^libnvidia-ml\.so\.1$/, /^libnvidia-ptxjitcompiler\.so\.1$/, /^libnvidia-encode\.so\.1$/, /^libnvidia-gpucomp\.so\.[\d.]+$/, /^libnvcuvid\.so\.1$/, /^libnvoptix\.so\.1$/];
const FLATPAK = ['/var/lib/flatpak/runtime', path.join(HOME, '.local/share/flatpak/runtime')];

/** @type {{ env: Record<string, string>, note?: string } | null} */
let known = null;

/** The version of the kernel module now loaded, such as "620.70.06". */
function loadedVersion() {
  try {
    return /Module\s+(?:for\s+\S+\s+)?([\d.]{5,})/.exec(readFileSync('/proc/driver/nvidia/version', 'utf8'))?.[1] ?? null;
  } catch {
    return null;
  }
}

/** The version of the installed user-space library, from its file name. */
function installedVersion() {
  for (const lib of ['/usr/lib64/libnvidia-ml.so.1', '/usr/lib/x86_64-linux-gnu/libnvidia-ml.so.1']) {
    try {
      return /\.so\.([\d.]+)$/.exec(realpathSync(lib))?.[1] ?? null;
    } catch {
      // Not there.
    }
  }
  return null;
}

/** Flatpak's library folder for a driver version, if it is installed. */
function flatpakLibraries(version) {
  for (const root of FLATPAK) {
    const base = path.join(root, `org.freedesktop.Platform.GL.nvidia-${version.replaceAll('.', '-')}`, 'x86_64');
    if (!existsSync(base)) continue;
    for (const branch of readdirSync(base)) {
      const at = path.join(base, branch);
      const commit = existsSync(path.join(at, 'active')) ? 'active' : readdirSync(at)[0];
      const lib = path.join(at, commit ?? '', 'files', 'lib');
      if (commit && existsSync(path.join(lib, 'libcuda.so.1'))) return lib;
    }
  }
  return null;
}

/**
 * Environment for programs that use the graphics card. Empty unless the loaded driver and the
 * installed libraries differ and matching ones are found.
 * @returns {{ env: Record<string, string>, note?: string }}
 */
export function cardEnv() {
  if (known) return known;
  known = { env: {} };
  const loaded = loadedVersion();
  const installed = installedVersion();
  if (!loaded || !installed || loaded === installed) return known;
  const from = flatpakLibraries(loaded);
  if (!from) {
    known.note = `The graphics driver was updated to ${installed} but ${loaded} is still loaded, so programs that use the card cannot run until the computer is restarted.`;
    return known;
  }
  const dir = path.join(CACHE_DIR, 'gpu-libs', loaded);
  mkdirSync(dir, { recursive: true });
  for (const name of readdirSync(from)) {
    if (!LIBRARIES.some((re) => re.test(name))) continue;
    const link = path.join(dir, name);
    const target = path.join(from, name);
    let current = null;
    try {
      current = readlinkSync(link);
    } catch {
      // No such link yet.
    }
    if (current !== target && current === null && !existsSync(link)) symlinkSync(target, link);
  }
  const prior = process.env.LD_LIBRARY_PATH;
  known.env = { LD_LIBRARY_PATH: prior ? `${dir}:${prior}` : dir };
  known.note = `The graphics driver was updated to ${installed} but ${loaded} is still loaded; voices that use the card run with Flatpak's copy of ${loaded} until the computer is restarted.`;
  return known;
}
