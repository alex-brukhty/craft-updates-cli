import { remote, remoteOrThrow, shq } from './ssh.js';

/** Returns `git status --porcelain` lines (empty array = clean). */
export async function status(server) {
  const res = await remote(server, 'git status --porcelain');
  if (res.code !== 0) {
    throw new Error(`${server.path} is not a git repository on the server (or git is unavailable):\n${res.stderr.trim()}`);
  }
  return res.stdout.split('\n').filter(Boolean);
}

export async function currentBranch(server) {
  const res = await remoteOrThrow(server, 'git rev-parse --abbrev-ref HEAD');
  return res.stdout.trim();
}

export async function commitAndPush(server, message, { push = true } = {}) {
  await remoteOrThrow(server, `git add -A && git commit -q -m ${shq(message)}`);
  const { stdout: sha } = await remoteOrThrow(server, 'git rev-parse --short HEAD');
  if (push) {
    await remoteOrThrow(server, 'git push -q');
  }
  return sha.trim();
}

/** Upstream ref of the current branch (e.g. origin/main), or null if none is set. */
export async function upstream(server) {
  const res = await remote(server, 'git rev-parse --abbrev-ref --symbolic-full-name @{u}');
  return res.code === 0 ? res.stdout.trim() : null;
}

/** Commits on HEAD that are not on the upstream yet (oneline format). */
export async function unpushedCommits(server) {
  const res = await remoteOrThrow(server, 'git log --format="%h %s" @{u}..HEAD');
  return res.stdout.split('\n').filter(Boolean);
}

export async function push(server) {
  await remoteOrThrow(server, 'git push -q');
}
