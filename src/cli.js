import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { styleText } from 'node:util';
import { Command, InvalidArgumentError } from 'commander';
import { configPath, expandHome, getServer, loadServers, saveServers } from './config.js';
import { checkUpdates, runUpdate } from './craft.js';
import * as git from './git.js';
import { remoteOrThrow } from './ssh.js';
import { confirm } from '@inquirer/prompts';
import { ALL, isPromptExit, pickServer, pickUpdates } from './pickers.js';
import { createPrompter } from './prompt.js';
import { parseCsv, toCsv } from './csv.js';

const c = (style, text) => styleText(style, text, { stream: process.stdout });
const ok = (msg) => console.log(`${c('green', '✔')} ${msg}`);
const warn = (msg) => console.log(`${c('yellow', '!')} ${msg}`);
const step = (msg) => console.log(`${c('cyan', '→')} ${msg}`);

function formatUpdates(updates) {
  const width = Math.max(...updates.map((u) => u.handle.length));
  return updates
    .map((u) => {
      const note = u.note ? ` ${c(u.note.includes('critical') ? 'red' : /expired/i.test(u.note) ? 'yellow' : 'dim', u.note)}` : '';
      return `    ${u.handle.padEnd(width)}  ${c('dim', u.from)} → ${c('green', u.to)}${note}`;
    })
    .join('\n');
}

function port(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new InvalidArgumentError('Must be a port number.');
  return n;
}

// ---------------------------------------------------------------------------

const resolveKey = (p) => path.resolve(expandHome(p));

/** Validators return an error message, or undefined when the value is fine. */
function registerFields(servers, force) {
  const noSpaces = (label) => (v) => (!v ? `${label} is required.` : /\s/.test(v) ? `${label} cannot contain spaces.` : undefined);
  return [
    {
      key: 'name',
      message: 'Server name:',
      validate: (v) =>
        noSpaces('Name')(v) ??
        (v === 'all' ? '"all" is reserved; choose another name.' : undefined) ??
        (servers[v] && !force ? `"${v}" already exists (use --force to overwrite).` : undefined),
    },
    { key: 'ip', message: 'IP or hostname:', validate: noSpaces('IP/hostname') },
    { key: 'user', message: 'SSH user:', validate: noSpaces('User') },
    {
      key: 'sshKey',
      message: 'SSH private key path:',
      default: ['id_ed25519', 'id_rsa'].map((f) => `~/.ssh/${f}`).find((f) => fs.existsSync(resolveKey(f))),
      pathCompletion: true,
      validate: (v) => {
        if (!v) return 'Key path is required.';
        const key = resolveKey(v);
        if (!fs.existsSync(key)) return `File not found: ${key}`;
        if (!fs.statSync(key).isFile()) return `Not a file: ${key}`;
        if (key.endsWith('.pub')) return 'That is the public key; point to the private key.';
      },
    },
    {
      key: 'craftPath',
      message: 'Craft project path on the server:',
      validate: (v) => (!v ? 'Path is required.' : v.startsWith('/') ? undefined : 'Use an absolute path (starting with /).'),
    },
  ];
}

async function register(name, ip, user, sshKey, craftPath, opts, cmd) {
  const servers = loadServers();
  const fields = registerFields(servers, opts.force);
  const values = { name, ip, user, sshKey, craftPath };
  const missing = fields.filter((f) => values[f.key] === undefined);
  const wizard = opts.interactive || missing.length > 0;

  if (wizard) {
    const prompter = createPrompter();
    try {
      console.log(c('bold', 'Register a server') + c('dim', ' (Ctrl+C to cancel)\n'));
      for (const field of fields) {
        // With --interactive, arguments already given become the defaults.
        if (!opts.interactive && values[field.key] !== undefined) continue;
        values[field.key] = await prompter.ask({ ...field, default: values[field.key] ?? field.default });
      }
      if (cmd.getOptionValueSource('port') === 'default') {
        const p = await prompter.ask({
          message: 'SSH port:',
          default: opts.port,
          validate: (v) => (Number.isInteger(Number(v)) && v > 0 && v < 65536 ? undefined : 'Must be a port number.'),
        });
        opts.port = Number(p);
      }
      if (cmd.getOptionValueSource('php') === 'default') {
        opts.php = await prompter.ask({ message: 'PHP binary on the server:', default: opts.php });
      }

      console.log(
        `\n  ${c('bold', values.name)}  ${values.user}@${values.ip}:${opts.port}  ${values.craftPath}\n` +
          `  key ${resolveKey(values.sshKey)}  php ${opts.php}\n`,
      );
      if (!(await prompter.confirm('Save this server?'))) return warn('Cancelled; nothing saved.');
    } finally {
      prompter.close();
    }
  } else {
    for (const field of fields) {
      const error = field.validate(values[field.key]);
      if (error) throw new Error(error);
    }
  }

  servers[values.name] = {
    ip: values.ip,
    user: values.user,
    key: resolveKey(values.sshKey),
    path: values.craftPath,
    port: opts.port,
    php: opts.php,
  };
  saveServers(servers);
  ok(`Registered ${c('bold', values.name)} (${values.user}@${values.ip}:${opts.port} → ${values.craftPath})`);
  console.log(c('dim', `  saved to ${configPath()}`));
}

const CSV_COLUMNS = ['name', 'ip', 'user', 'key', 'path', 'port', 'php'];
const CSV_ALIASES = { host: 'ip', hostname: 'ip', ssh_key: 'key', sshkey: 'key', craft_path: 'path', craftpath: 'path' };

/** Store keys under the home directory as ~/... so the CSV works on other machines. */
function portableKey(key) {
  const home = os.homedir();
  return key.startsWith(home + path.sep) ? `~${key.slice(home.length)}` : key;
}

function exportCsv(file, opts) {
  const servers = loadServers();
  const names = Object.keys(servers);
  if (!names.length) throw new Error('No servers registered; nothing to export.');
  const rows = [
    CSV_COLUMNS,
    ...names.map((n) => {
      const s = servers[n];
      return [n, s.ip, s.user, portableKey(s.key), s.path, s.port ?? 22, s.php ?? 'php'];
    }),
  ];
  const csv = toCsv(rows);
  if (!file || file === '-') return process.stdout.write(csv);
  if (fs.existsSync(file) && !opts.force) throw new Error(`${file} already exists. Use --force to overwrite.`);
  fs.writeFileSync(file, csv, { mode: 0o600 });
  ok(`Exported ${names.length} server(s) to ${file}`);
}

function importCsv(file, opts) {
  const text = file === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(file, 'utf8');
  const [header, ...rows] = parseCsv(text);
  if (!header) throw new Error(`${file} is empty.`);

  const cols = header.map((h) => {
    const k = h.trim().toLowerCase().replace(/[\s-]+/g, '_');
    return CSV_ALIASES[k] ?? k;
  });
  const required = ['name', 'ip', 'user', 'key', 'path'];
  const absent = required.filter((r) => !cols.includes(r));
  if (absent.length) {
    throw new Error(`Missing column(s): ${absent.join(', ')}. Expected header: ${CSV_COLUMNS.join(',')} (port and php are optional).`);
  }

  const servers = loadServers();
  const validators = Object.fromEntries(registerFields({}, true).map((f) => [f.key, f.validate]));
  const errors = [];
  const warnings = [];
  const incoming = {};

  rows.forEach((cells, i) => {
    const line = i + 2; // 1-based, after the header
    const r = Object.fromEntries(cols.map((col, j) => [col, (cells[j] ?? '').trim()]));
    const rowErrors = [
      validators.name(r.name),
      validators.ip(r.ip),
      validators.user(r.user),
      validators.craftPath(r.path),
    ].filter(Boolean);

    const keyError = validators.sshKey(r.key);
    if (keyError?.startsWith('File not found')) warnings.push(`line ${line} (${r.name}): ${keyError}`);
    else if (keyError) rowErrors.push(keyError);

    const portNum = r.port ? Number(r.port) : 22;
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) rowErrors.push(`Invalid port "${r.port}".`);
    if (r.name && incoming[r.name]) rowErrors.push(`Duplicate name "${r.name}" in the file.`);

    if (rowErrors.length) {
      errors.push(`line ${line}${r.name ? ` (${r.name})` : ''}: ${rowErrors.join(' ')}`);
      return;
    }
    incoming[r.name] = { ip: r.ip, user: r.user, key: resolveKey(r.key), path: r.path, port: portNum, php: r.php || 'php' };
  });

  if (errors.length) {
    throw new Error(`Nothing imported; fix these rows first:\n${errors.map((e) => `    ${e}`).join('\n')}`);
  }
  if (!Object.keys(incoming).length) throw new Error(`${file} has no server rows.`);

  const added = [];
  const updated = [];
  const skipped = [];
  for (const [name, server] of Object.entries(incoming)) {
    if (!servers[name]) added.push(name);
    else if (opts.force) updated.push(name);
    else {
      skipped.push(name);
      continue;
    }
    servers[name] = server;
  }

  for (const w of warnings) warn(w);
  if (opts.dryRun) {
    console.log(c('dim', 'Dry run; nothing saved.'));
  } else if (added.length || updated.length) {
    saveServers(servers);
  }
  if (added.length) ok(`${opts.dryRun ? 'Would add' : 'Added'} ${added.length}: ${added.join(', ')}`);
  if (updated.length) ok(`${opts.dryRun ? 'Would overwrite' : 'Overwrote'} ${updated.length}: ${updated.join(', ')}`);
  if (skipped.length) warn(`Skipped ${skipped.length} existing (use --force to overwrite): ${skipped.join(', ')}`);
}

function list() {
  const servers = loadServers();
  const names = Object.keys(servers);
  if (!names.length) return console.log('No servers registered.');
  for (const name of names) {
    const s = servers[name];
    console.log(`${c('bold', name)}  ${s.user}@${s.ip}:${s.port ?? 22}  ${s.path}  ${c('dim', s.key)}`);
  }
}

function remove(name) {
  const servers = loadServers();
  getServer(name);
  delete servers[name];
  saveServers(servers);
  ok(`Removed ${name}`);
}

async function check(target) {
  const servers = loadServers();
  if (target === undefined) {
    const picked = await pickServer(servers, { allowAll: true, message: 'Check which server?' });
    target = picked === ALL ? 'all' : picked;
  }
  const names = target === 'all' ? Object.keys(servers) : [target];
  if (!names.length) throw new Error('No servers registered; run `craft-update register` first.');
  names.forEach(getServer); // validate

  if (names.length > 1) step(`Checking ${names.length} servers…`);
  const results = await Promise.allSettled(names.map((n) => checkUpdates(servers[n])));

  let failed = 0;
  results.forEach((res, i) => {
    const name = c('bold', names[i]);
    console.log();
    if (res.status === 'rejected') {
      failed++;
      console.log(`${c('red', '✖')} ${name}: ${res.reason.message}`);
    } else if (res.value.updates.length) {
      console.log(`${c('yellow', '●')} ${name}: ${res.value.updates.length} update(s) available`);
      console.log(formatUpdates(res.value.updates));
    } else if (/up.to.date/i.test(res.value.raw)) {
      console.log(`${c('green', '✔')} ${name}: up to date`);
    } else {
      console.log(`${c('yellow', '?')} ${name}: could not parse output:\n${res.value.raw}`);
    }
  });
  if (failed) process.exitCode = 1;
}

async function update(name, handles, opts) {
  if (name === undefined) name = await pickServer(loadServers(), { message: 'Update which server?' });
  const server = getServer(name);
  if (handles.includes('all')) {
    throw new Error('"update all" was removed to avoid accidental updates. Run `craft-update update ' + name + '` to pick from a checklist.');
  }
  const choose = handles.length === 0; // pick from a checklist once updates are known
  let wanted = handles;
  const prefix = c('dim', `[${name}] `);

  step(`Checking git working tree on ${name}…`);
  const dirty = await git.status(server);
  if (dirty.length && !opts.allowDirty) {
    throw new Error(
      `Working tree on ${name} has uncommitted changes; refusing to update so the commit only contains the update.\n` +
        dirty.map((l) => `    ${l}`).join('\n') +
        '\nCommit/clean them first, or pass --allow-dirty.',
    );
  }

  step(`Fetching available updates on ${name}…`);
  const { updates } = await checkUpdates(server);
  if (choose) {
    if (!updates.length) return ok(`Nothing to update on ${name}.`);
    wanted = await pickUpdates(updates, (u) => formatUpdates([u]).trim());
  }
  const bareHandle = (h) => h.split(':')[0];
  const pinned = wanted.filter((h) => h.includes(':'));
  const selected = updates.filter((u) => wanted.map(bareHandle).includes(u.handle));
  const missing = wanted.map(bareHandle).filter((h) => !updates.some((u) => u.handle === h) && !pinned.some((p) => bareHandle(p) === h));
  if (missing.length) warn(`No update available for: ${missing.join(', ')}`);
  if (!selected.length && !pinned.length) {
    ok(`Nothing to update on ${name}.`);
    return;
  }
  const targets = wanted.filter((h) => !missing.includes(h));
  const pinnedOnly = pinned.filter((p) => !selected.some((u) => u.handle === bareHandle(p)));

  console.log(`\nAbout to update ${c('bold', name)} (${server.user}@${server.ip}), with a database backup${opts.withExpired ? c('yellow', ', including plugins with expired licenses') : ''}:`);
  if (selected.length) console.log(formatUpdates(selected));
  for (const p of pinnedOnly) console.log(`    ${p}`);
  console.log();
  if (!opts.yes) {
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      throw new Error('Confirmation needed but there is no interactive terminal. Pass -y to update without asking.');
    }
    if (!(await confirm({ message: 'Proceed with this update?', default: false }))) {
      return warn('Cancelled; nothing was changed.');
    }
  }

  step(`Running php craft update ${targets.join(' ')} --backup=1${opts.withExpired ? ' --with-expired=1' : ''} on ${name}…`);
  await runUpdate(server, targets, { prefix, allowAdminChanges: opts.adminChanges, withExpired: opts.withExpired });
  ok('Update finished');

  if (!opts.commit) return warn('Skipping commit (--no-commit).');

  const changes = await git.status(server);
  if (!changes.length) return warn('Update produced no file changes; nothing to commit.');

  const summary = selected.map((u) => `${u.handle} ${u.from} => ${u.to}`);
  const message =
    opts.message ??
    (summary.length === 1 ? `Update ${summary[0]}` : `Update Craft CMS dependencies\n\n${summary.map((s) => `- ${s}`).join('\n')}`);

  const branch = await git.currentBranch(server);
  step(`Committing ${changes.length} changed file(s) on ${branch}${opts.push ? ' and pushing' : ''}…`);
  const sha = await git.commitAndPush(server, message, { push: opts.push });
  ok(`Committed ${c('bold', sha)}${opts.push ? ` and pushed ${branch}` : ` (not pushed; run \`craft-update push ${name}\` when ready)`}`);
}

async function pushCmd(name, opts) {
  if (name === undefined) name = await pickServer(loadServers(), { message: 'Push which server?' });
  const server = getServer(name);

  step(`Checking git status on ${name}…`);
  const branch = await git.currentBranch(server);
  const up = await git.upstream(server);
  if (!up) {
    throw new Error(`Branch ${branch} on ${name} has no upstream. Set one on the server with \`git push -u origin ${branch}\`.`);
  }
  if (opts.fetch) await remoteOrThrow(server, 'git fetch -q');

  const commits = await git.unpushedCommits(server);
  const dirty = await git.status(server);
  if (dirty.length) warn(`${name} has ${dirty.length} uncommitted change(s); they will not be pushed.`);
  if (!commits.length) return ok(`Nothing to push; ${branch} on ${name} is up to date with ${up}.`);

  console.log(`\n${commits.length} commit(s) on ${c('bold', name)} to push from ${branch} → ${up}:`);
  console.log(commits.map((l) => `    ${c('yellow', l.slice(0, l.indexOf(' ')))}${l.slice(l.indexOf(' '))}`).join('\n') + '\n');
  if (!opts.yes) {
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      throw new Error('Confirmation needed but there is no interactive terminal. Pass -y to push without asking.');
    }
    if (!(await confirm({ message: 'Push these commits?', default: false }))) return warn('Cancelled; nothing was pushed.');
  }

  step(`Pushing ${branch} on ${name}…`);
  await git.push(server);
  ok(`Pushed ${commits.length} commit(s) to ${up}`);
}

// ---------------------------------------------------------------------------

export function run(argv) {
  const program = new Command();
  const action = (fn) => async (...args) => {
    try {
      await fn(...args);
    } catch (err) {
      if (isPromptExit(err)) {
        process.exitCode = 130;
        return;
      }
      console.error(`${styleText('red', '✖', { stream: process.stderr })} ${err.message}`);
      process.exitCode = 1;
    }
  };

  program
    .name('craft-update')
    .description('Check and update Craft CMS on remote servers over SSH, then commit and push the result.');

  program
    .command('register')
    .description('Register a server (missing arguments are asked for one by one)')
    .argument('[name]', 'name to refer to this server by')
    .argument('[ip]', 'server IP or hostname')
    .argument('[user]', 'SSH user')
    .argument('[ssh-key]', 'path to the private SSH key')
    .argument('[craft-path]', 'absolute path to the Craft project on the server')
    .option('-i, --interactive', 'ask for every value, using any given arguments as defaults')
    .option('-p, --port <port>', 'SSH port', port, 22)
    .option('--php <binary>', 'PHP binary on the server', 'php')
    .option('-f, --force', 'overwrite an existing server with the same name')
    .action(action(register));

  program.command('list').alias('ls').description('List registered servers').action(action(list));

  program.command('remove').alias('rm').argument('<name>').description('Remove a registered server').action(action(remove));

  program
    .command('check')
    .description('Show available updates for one server, or "all" servers (no argument: pick from a list)')
    .argument('[server]', 'server name, or "all"')
    .action(action(check));

  program
    .command('update')
    .description('Update Craft and/or plugins (with DB backup), then commit and push (no arguments: pick from lists)')
    .argument('[server]', 'server name')
    .argument('[handles...]', 'handles to update (craft, plugin-handle, handle:version); omit to pick from a checklist')
    .option('-y, --yes', 'skip the confirmation prompt')
    .option('-m, --message <msg>', 'custom commit message')
    .option('--no-commit', 'run the update but do not commit')
    .option('--no-push', 'commit but do not push')
    .option('--with-expired', 'also update plugins whose licenses have expired (passed to craft update)')
    .option('--no-admin-changes', "don't force allowAdminChanges=true for the update command")
    .option('--allow-dirty', 'update even if the server working tree has uncommitted changes')
    .action(action(update));

  program
    .command('export')
    .description('Export registered servers to CSV (stdout if no file is given)')
    .argument('[file]', 'CSV file to write, or - for stdout')
    .option('-f, --force', 'overwrite the file if it exists')
    .action(action(exportCsv));

  program
    .command('import')
    .description('Import servers from CSV (columns: name,ip,user,key,path[,port,php])')
    .argument('<file>', 'CSV file to read, or - for stdin')
    .option('-f, --force', 'overwrite servers that already exist')
    .option('--dry-run', 'validate and show what would change without saving')
    .action(action(importCsv));

  program
    .command('push')
    .description('Push unpushed commits on the server to its upstream (no argument: pick from a list)')
    .argument('[server]', 'server name')
    .option('-y, --yes', 'skip the confirmation prompt')
    .option('--fetch', 'git fetch first, so the list of commits to push is accurate')
    .action(action(pushCmd));

  return program.parseAsync(argv);
}
