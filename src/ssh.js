import { spawn } from 'node:child_process';

/** Quote a value for a POSIX shell on the remote side. */
export function shq(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function sshArgs(server, remoteCommand) {
  return [
    '-i', server.key,
    '-p', String(server.port ?? 22),
    '-o', 'BatchMode=yes',
    '-o', 'IdentitiesOnly=yes',
    '-o', 'ConnectTimeout=15',
    '-o', 'StrictHostKeyChecking=accept-new',
    `${server.user}@${server.ip}`,
    remoteCommand,
  ];
}

/**
 * Run a command on the server, inside the Craft project directory.
 * Resolves with { code, stdout, stderr }; never rejects on a non-zero exit.
 * With `stream: true`, output is also echoed live (prefixed) as it arrives.
 */
export function remote(server, command, { stream = false, prefix = '' } = {}) {
  const full = `cd ${shq(server.path)} && ${command}`;
  return new Promise((resolve, reject) => {
    const child = spawn('ssh', sshArgs(server, full), { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const echo = (target) => (chunk) => {
      if (!stream) return;
      const text = chunk.toString();
      target.write(prefix ? text.replace(/^(?=.)/gm, prefix) : text);
    };
    child.stdout.on('data', (c) => { stdout += c; echo(process.stdout)(c); });
    child.stderr.on('data', (c) => { stderr += c; echo(process.stderr)(c); });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

export async function remoteOrThrow(server, command, opts) {
  const res = await remote(server, command, opts);
  if (res.code !== 0) {
    const detail = (res.stderr || res.stdout).trim();
    const err = new Error(`Remote command failed (exit ${res.code}): ${command}${detail ? `\n${detail}` : ''}`);
    err.result = res;
    throw err;
  }
  return res;
}
