/**
 * Host half of the autostart bundle.
 *
 * Owns the durable `mode` preference and reconciles the Windows sign-in
 * autostart entry (`HKCU\...\CurrentVersion\Run`) with it: once when the plugin
 * activates, and again whenever Settings writes a new value. `volatile()` keeps
 * the field editable without reloading the plugin; the settings service reports
 * the write through `settings/document-updated`.
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import z from '@deepseek-ai/schemastery';

/** Registry key holding per-user sign-in autostart entries. */
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
/** Value name this bundle owns inside that key. */
const RUN_VALUE = 'DeepSeek Harness';
/** Autostart disabled. */
const MODE_OFF = 'off';
/** Start DeepSeek Harness when the current user signs in. */
const MODE_LOGON = 'logon';

/**
 * Durable autostart preference.
 * @property mode - `off` or `logon`; volatile so a change needs no plugin reload.
 */
export const Config = z.object({
  mode: z.string().default(MODE_OFF).volatile(),
});

/**
 * Read the accepted mode from the volatile config binding.
 * @param config - validated live config.
 * @returns the mode to apply.
 */
function readMode(config) {
  try {
    const raw = typeof config?.mode?.get === 'function' ? config.mode.get() : config?.mode;
    return raw === MODE_LOGON ? MODE_LOGON : MODE_OFF;
  } catch {
    return MODE_OFF;
  }
}

/**
 * Resolve the installed desktop executable that a sign-in should launch.
 * @returns absolute path to `DeepSeek Harness.exe`, or undefined when the shell
 * cannot be located (a Host running outside the desktop app).
 */
function desktopExecutable() {
  const candidates = [];
  if (typeof process.execPath === 'string' && /harness.*\.exe$/i.test(process.execPath)) {
    candidates.push(process.execPath);
  }
  if (typeof process.resourcesPath === 'string' && process.resourcesPath.length > 0) {
    candidates.push(join(dirname(process.resourcesPath), 'DeepSeek Harness.exe'));
  }
  candidates.push(join(process.env.LOCALAPPDATA ?? '', 'Programs', 'DeepSeek Harness', 'DeepSeek Harness.exe'));
  for (const candidate of candidates) {
    if (candidate.length === 0) continue;
    try {
      if (existsSync(candidate)) return candidate;
    } catch {
      /* an unreadable candidate is simply skipped */
    }
  }
  return undefined;
}

/**
 * Run one Windows tool without blocking the plugin.
 * @param file - executable name.
 * @param args - arguments.
 * @returns whether the command succeeded, plus its streams.
 */
function run(file, args) {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: 20000 }, (error, stdout, stderr) => {
      resolve({
        ok: error === null || error === undefined,
        stdout: String(stdout ?? ''),
        stderr: String(stderr ?? ''),
      });
    });
  });
}

/**
 * Whether the owned Run value currently points at the desktop executable.
 * @returns true when the entry exists.
 */
export async function isRegistered() {
  if (process.platform !== 'win32') return false;
  const result = await run('reg.exe', ['query', RUN_KEY, '/v', RUN_VALUE]);
  return result.ok && /DeepSeek Harness\.exe/i.test(result.stdout);
}

/**
 * Reconcile the sign-in entry with one mode.
 * @param mode - accepted mode.
 * @returns an explicit outcome; `ok` is false with a reason on failure.
 */
export async function applyMode(mode) {
  if (process.platform !== 'win32') return { ok: false, reason: 'unsupported-platform' };
  if (mode === MODE_OFF) {
    const result = await run('reg.exe', ['delete', RUN_KEY, '/v', RUN_VALUE, '/f']);
    // A missing value is an already-satisfied state, not a failure.
    if (result.ok) return { ok: true, mode, changed: true };
    const absent = /unable to find|cannot find|找不到/i.test(result.stderr + result.stdout);
    return absent ? { ok: true, mode, changed: false } : { ok: false, reason: 'registry-delete-failed', detail: result.stderr };
  }
  const executable = desktopExecutable();
  if (executable === undefined) return { ok: false, reason: 'desktop-executable-not-found' };
  const result = await run('reg.exe', ['add', RUN_KEY, '/v', RUN_VALUE, '/t', 'REG_SZ', '/d', `"${executable}"`, '/f']);
  return result.ok
    ? { ok: true, mode, changed: true, executable }
    : { ok: false, reason: 'registry-write-failed', detail: result.stderr };
}

/**
 * Install the reconciler: apply the saved mode now, then follow Settings writes.
 * @param ctx - Host plugin context.
 * @param config - validated live config.
 */
export function apply(ctx, config) {
  let applied;
  let queue = Promise.resolve();

  /**
   * Serialize reconciliations and remember the last applied mode, so a burst of
   * settings events costs one registry read.
   * @param force - reconcile even when the mode did not change.
   */
  const reconcile = (force = false) => {
    queue = queue
      .then(async () => {
        const mode = readMode(config);
        if (!force && mode === applied) return;
        applied = mode;
        const outcome = await applyMode(mode);
        if (!outcome.ok) {
          console.warn('[dsh-autostart-win] could not update the sign-in entry', outcome.reason, outcome.detail ?? '');
          // Forget the optimistic marker so the next settings event retries.
          applied = undefined;
        }
      })
      .catch((error) => {
        console.warn('[dsh-autostart-win] reconcile failed', error);
      });
    return queue;
  };

  reconcile(true);
  ctx.on('settings/document-updated', () => {
    reconcile();
  });
  ctx.on('app-boot/config-reload', () => {
    reconcile(true);
  });
}
