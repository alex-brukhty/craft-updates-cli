import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { styleText } from 'node:util';

const c = (style, text) => styleText(style, text, { stream: process.stdout });

/** Tab-complete local file paths (supports a leading ~). */
function completePath(line) {
  const expanded = line.startsWith('~') ? os.homedir() + line.slice(1) : line;
  const dir = expanded.endsWith('/') ? expanded : path.dirname(expanded);
  const base = expanded.endsWith('/') ? '' : path.basename(expanded);
  let entries = [];
  try {
    entries = fs.readdirSync(dir || '.', { withFileTypes: true });
  } catch {
    return [[], line];
  }
  const prefix = line.slice(0, line.length - base.length);
  const hits = entries
    .filter((e) => e.name.startsWith(base) && (base.startsWith('.') || !e.name.startsWith('.')))
    .map((e) => prefix + e.name + (e.isDirectory() ? '/' : ''));
  return [hits, line];
}

/**
 * Line-based prompter. Lines are queued as they arrive, so it works the same
 * for a terminal and for piped input.
 */
export function createPrompter() {
  let completer = null;
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: Boolean(process.stdin.isTTY),
    completer: (line) => (completer ? completer(line) : [[], line]),
  });
  const lines = [];
  const waiting = [];
  let closed = false;

  rl.on('line', (line) => (waiting.length ? waiting.shift().resolve(line) : lines.push(line)));
  rl.on('close', () => {
    closed = true;
    if (waiting.length) process.stdout.write('\n');
    for (const w of waiting.splice(0)) w.reject(new Error('Input ended before the wizard finished.'));
  });
  rl.on('SIGINT', () => {
    process.stdout.write('\n');
    rl.close();
    process.exit(130);
  });

  const nextLine = () => {
    if (lines.length) return Promise.resolve(lines.shift());
    if (closed) return Promise.reject(new Error('Input ended before the wizard finished.'));
    return new Promise((resolve, reject) => waiting.push({ resolve, reject }));
  };

  /**
   * Ask one question, re-asking until `validate` returns nothing.
   * @param {object} q
   * @param {string} q.message
   * @param {string} [q.default]
   * @param {(value: string) => string | undefined} [q.validate] returns an error message
   * @param {boolean} [q.pathCompletion]
   */
  async function ask({ message, default: def, validate, pathCompletion = false }) {
    completer = pathCompletion ? completePath : null;
    for (;;) {
      const hint = def !== undefined && def !== '' ? c('dim', ` (${def})`) : '';
      rl.setPrompt(`${c('cyan', '?')} ${c('bold', message)}${hint} `);
      rl.prompt();
      const raw = (await nextLine()).trim();
      if (!process.stdin.isTTY) process.stdout.write(`${raw}\n`);
      const value = raw === '' && def !== undefined ? String(def) : raw;
      const error = validate?.(value);
      if (!error) return value;
      console.log(`  ${c('red', '✖')} ${error}`);
    }
  }

  async function confirm(message, def = true) {
    const answer = await ask({
      message: `${message} ${c('dim', def ? '[Y/n]' : '[y/N]')}`,
      validate: (v) => (v === '' || /^(y|yes|n|no)$/i.test(v) ? undefined : 'Answer y or n.'),
    });
    return answer === '' ? def : /^y/i.test(answer);
  }

  return { ask, confirm, close: () => rl.close() };
}
