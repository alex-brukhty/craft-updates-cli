import { remote, remoteOrThrow, shq } from './ssh.js';

const ANSI = /\x1b\[[0-9;]*m/g;

/**
 * Parse the output of `php craft update` (the info action), e.g.
 *     - craft 5.5.0 => 5.5.1
 *     - feed-me 6.4.0 => 6.5.0 (critical)
 */
export function parseUpdates(output) {
  const updates = [];
  for (const line of output.replace(ANSI, '').split(/\r?\n/)) {
    const m = line.match(/^\s*-\s+([\w.-]+)\s+(\S+)\s+=>\s+(\S+)(.*)$/);
    if (m) {
      updates.push({ handle: m[1], from: m[2], to: m[3], note: m[4].trim() });
    }
  }
  return updates;
}

function php(server) {
  return server.php ?? 'php';
}

/** Run `php craft update` and return parsed updates plus raw output. */
export async function checkUpdates(server) {
  const res = await remote(server, `${php(server)} craft update --interactive=0`);
  const output = (res.stdout + res.stderr).replace(ANSI, '');
  if (res.code !== 0) {
    throw new Error(`php craft update failed (exit ${res.code})\n${output.trim()}`);
  }
  return { updates: parseUpdates(output), raw: output.trim() };
}

/**
 * Run `php craft update <handles...> --backup=1`, streaming output.
 * By default allowAdminChanges is switched on for this one command only (via
 * Craft's CRAFT_* env override) so the update can write project config YAML.
 */
export async function runUpdate(server, handles, { prefix, allowAdminChanges = true, withExpired = false } = {}) {
  if (!handles.length) throw new Error('No handles to update.');
  const targets = handles.map(shq).join(' ');
  const env = allowAdminChanges ? 'CRAFT_ALLOW_ADMIN_CHANGES=true ' : '';
  const expired = withExpired ? ' --with-expired=1' : '';
  return remoteOrThrow(
    server,
    `${env}${php(server)} craft update ${targets} --backup=1${expired} --interactive=0`,
    { stream: true, prefix },
  );
}
