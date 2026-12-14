import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function configPath() {
  if (process.env.CRAFT_UPDATE_CONFIG) return process.env.CRAFT_UPDATE_CONFIG;
  const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(base, 'craft-update', 'servers.json');
}

export function expandHome(p) {
  if (p === '~') return os.homedir();
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

export function loadServers() {
  const file = configPath();
  if (!fs.existsSync(file)) return {};
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return data.servers ?? {};
  } catch (err) {
    throw new Error(`Could not read ${file}: ${err.message}`);
  }
}

export function saveServers(servers) {
  const file = configPath();
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify({ servers }, null, 2) + '\n', { mode: 0o600 });
}

export function getServer(name) {
  const servers = loadServers();
  const server = servers[name];
  if (!server) {
    const known = Object.keys(servers);
    throw new Error(
      `Unknown server "${name}".` +
        (known.length ? ` Registered: ${known.join(', ')}` : ' No servers registered yet; run `craft-update register`.'),
    );
  }
  return server;
}
