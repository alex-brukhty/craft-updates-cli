import { checkbox, search } from '@inquirer/prompts';

export const ALL = Symbol('all');

export function assertInteractive(what) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error(`No ${what} given and no interactive terminal to pick one. Pass it as an argument.`);
  }
}

/** Arrow-key server picker; typing filters by name, host, user or path. */
export async function pickServer(servers, { allowAll = false, message = 'Select a server' } = {}) {
  const names = Object.keys(servers);
  if (!names.length) throw new Error('No servers registered; run `craft-update register` first.');
  assertInteractive('server');

  const choices = names.map((name) => {
    const s = servers[name];
    return {
      name: `${name}  ${s.user}@${s.ip}`,
      value: name,
      description: `${s.user}@${s.ip}:${s.port ?? 22}  ${s.path}`,
      haystack: `${name} ${s.ip} ${s.user} ${s.path}`.toLowerCase(),
    };
  });
  const allChoice = { name: `All servers (${names.length})`, value: ALL, haystack: 'all' };

  return search({
    message,
    pageSize: 12,
    source: (term) => {
      const words = (term ?? '').toLowerCase().split(/\s+/).filter(Boolean);
      const hits = choices.filter((ch) => words.every((w) => ch.haystack.includes(w)));
      const list = allowAll && !words.length ? [allChoice, ...hits] : hits;
      return list.map(({ haystack, ...ch }) => ch);
    },
  });
}

/** Checkbox list of available updates; returns the selected handles. */
export async function pickUpdates(updates, format) {
  assertInteractive('handles');
  return checkbox({
    message: 'Select what to update',
    pageSize: 15,
    required: true,
    choices: updates.map((u) => ({ name: format(u), value: u.handle, checked: false })),
  });
}

/** True when the user pressed Ctrl+C inside an inquirer prompt. */
export const isPromptExit = (err) => err?.name === 'ExitPromptError';
