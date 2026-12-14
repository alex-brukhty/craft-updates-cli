# craft-update CLI

Check and update Craft CMS on remote servers over SSH, then commit and push the result.

## Install

```sh
npm install
npm link          # puts `craft-update` on your PATH
```

Requires Node 22.22+ and the system `ssh` client. The tool uses your local `ssh` binary, so it also follows your `~/.ssh/config` and `known_hosts`.

## Usage

```sh
# Register a server: step-by-step wizard
craft-update register

# ...or pass everything at once (any missing arguments are asked for)
craft-update register <name> <ip> <user> <ssh-key> <craft-path> [--port 22] [--php php]
craft-update register acme 203.0.113.10 deploy ~/.ssh/acme_ed25519 /var/www/acme

# Walk through every field, using the given arguments as defaults
craft-update register acme --interactive

craft-update list
craft-update remove acme

# Check for updates
craft-update check                  # pick a server (or "All servers") from a list
craft-update check all
craft-update check acme

# Update (always runs with --backup=1), then commit + push on the server
craft-update update                 # pick a server, then tick the updates to apply
craft-update update acme            # pick the updates for acme
craft-update update acme craft feed-me seomatic
craft-update update acme craft:5.5.1          # pin a version

# Push commits that are on the server but not on the remote yet
craft-update push                   # pick a server from a list
craft-update push acme              # lists the unpushed commits, asks y/N, then pushes
craft-update push acme -y --fetch   # no prompt; fetch first for an accurate list
```

The wizard checks each answer as you go and asks again if it's invalid. It catches a reserved or duplicate name, a missing key file, a `.pub` key and a relative path. Press Tab to complete the key path. It shows a summary and asks for confirmation before saving.

With no server, `check` and `update` open a picker: use the arrow keys to move, type to filter by name, host, user or path, and press Enter to choose. With no handles, `update` fetches the available updates and shows a checklist with nothing ticked. Space toggles an item and Enter confirms. Before anything runs, `update` lists what it is about to change and asks `Proceed? (y/N)`. The default is No. There is no `update all`, so nothing gets updated by accident. The pickers and the confirmation need an interactive terminal. In scripts or cron, pass the server and handles, and add `-y` to skip the confirmation.

### Import and export (CSV)

```sh
craft-update export servers.csv        # or no file / - for stdout
craft-update import servers.csv        # skips names that already exist
craft-update import servers.csv --force --dry-run   # preview overwrites
```

The columns are `name,ip,user,key,path,port,php`. `port` (default 22) and `php` (default `php`) are optional, columns can be in any order, and headers like `host`, `SSH Key` and `Craft Path` are also accepted. Export writes key paths under your home folder as `~/...`, so the file works on another machine.

Import checks every row before saving anything. If any row is invalid (bad name, relative path, `.pub` key, bad port, or a name repeated in the file), it lists them all and imports nothing. A key file that doesn't exist on this machine only gives a warning, so you can import first and copy the keys later.

`update` options:

| Option | |
| --- | --- |
| `-y, --yes` | Skip the confirmation prompt (for scripts) |
| `-m, --message <msg>` | Custom commit message (default lists `handle from => to`) |
| `--no-commit` | Run the update but don't commit |
| `--no-push` | Commit but don't push |
| `--with-expired` | Pass `--with-expired=1` to `craft update`, so plugins with expired licenses update too. Craft then shows a "license purchase required" notice in the control panel until the licenses are renewed. |
| `--no-admin-changes` | Don't set `CRAFT_ALLOW_ADMIN_CHANGES=true` on the update command |
| `--allow-dirty` | Update even if the server's working tree has uncommitted changes |

## How `update` works

1. Runs `git status` in the Craft path on the server. It refuses to continue if the tree is dirty, so the commit only contains the update.
2. Runs `php craft update` to list the available updates. With no handles given, shows a checklist, then asks for confirmation.
3. Runs `CRAFT_ALLOW_ADMIN_CHANGES=true php craft update <handles...> --backup=1 [--with-expired=1] --interactive=0`, streaming the output. The environment variable turns on `allowAdminChanges` for this one command, so Craft can write the project config YAML even on servers where it's normally off. If a project's `bootstrap.php` loads `.env` in a way that overwrites existing variables, the override is ignored.
4. If that succeeded and files changed, runs `git add -A && git commit && git push` **on the server**.

## Server requirements

- The Craft path is a git checkout with an upstream branch set (`git push` with no arguments must work).
- The server can push to the remote (deploy key or credentials) and has a git `user.name`/`user.email` configured.

## Config

Servers are stored in `~/.config/craft-update/servers.json` (or `$XDG_CONFIG_HOME/craft-update/servers.json`). Set `CRAFT_UPDATE_CONFIG` to use a different file.
