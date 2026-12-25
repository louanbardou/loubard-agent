# Installation and configuration

## Requirements
Ubuntu server, Docker, Node 20+ at `/usr/bin/node`, `python3`, `acl`, `iptables`. LXD (snap) only for virtual machines. Self-update also needs `playwright-core` with Chromium.

## 1. Install
```bash
deploy/init_env.sh
sudo PUBLIC_URL=https://agent.example.com APPS_URL=https://apps.example.com bash deploy/server_setup.sh
```
`server_setup.sh` creates the `bizagent` user, `/srv/businessagent/projects`, the sandbox image, the filtered Docker networks and the systemd services. It adds your account to the `docker` group. It has not been run end to end on a fresh machine: read it first.

## 2. Reverse proxy
Send `https://agent.example.com/businessagent` to `127.0.0.1:3050`, and the apps host to `127.0.0.1:3031` (with WebSocket). Cookies are `Secure`, so HTTPS is required. Turn off response buffering for the event stream. The original runs behind a Cloudflare tunnel; with another proxy, overwrite the `cf-connecting-ip` header with the real client address, because the login rate limit trusts it.

## 3. A model

**Claude.** Install the Claude Code CLI at `/usr/local/bin/claude`, run `claude setup-token`, add `CLAUDE_CODE_OAUTH_TOKEN=...` to `app/.web.env` and restart `businessagent-web`. From a Mac, `DEPLOY_HOST=myserver deploy/claude-login.sh` does this over SSH. Check that your use fits Anthropic's terms.

**Qwen on RunPod.** See [../pod/README.md](../pod/README.md).

## 4. Settings (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `PUBLIC_URL` | local address | Address shown to external agents |
| `APPS_URL` | `http://127.0.0.1:3031` | Address of the apps gateway |
| `POD_ROOT` | `./pod` | Pod scripts, profiles and `.env` |
| `PROJECTS_DIR` | `/srv/businessagent/projects` | Projects |
| `VAULT_DIR` | `~/vault` | Markdown memory |
| `VAULT_SENSITIVE_REGEX` | `patient\|medical\|confidential\|confidentiel` | Notes hidden from keys without "sensitive" access |
| `MUSE_HIDE_REGEX` | `transcription` | Extra lines hidden from the external agent |
| `LONG_ROUNDS`, `LONG_HOURS` | 40, 12 | Limits of long tasks |

## Optional
- **Self-update:** install `playwright-core` (or set `PLAYWRIGHT_DIR`), allow your user to `sudo -n systemctl restart businessagent-web`, then `bash deploy/selfupdate-install.sh`. Its route script is specific to Cloudflare tunnels (`AGENT_HOSTNAME`); otherwise proxy `/businessagent-secours` to port 3052 yourself.
- **Vault sync with a Mac:** `deploy/mac-vault-sync.py` with `VAULT_LOCAL` and `VAULT_HOST`; put `deploy/vault-server.py` on the server. The `Voice/` folder is read-only for agents: fill it with your own script if you like.
- **Backups:** `deploy/backup-local.sh` and `deploy/vault-backup.sh`, with `BACKUP_DIR`. Schedule them yourself.
- **iPhone app:** in `ios/project.yml` set `AGENT_URL`, `DEVELOPMENT_TEAM` and the bundle identifier, then `ios/install-iphone.sh` (needs Xcode and XcodeGen).

## Tests
On Linux, without a GPU or a paid API: `node tests/root_e2e.js`, `node tests/skills.js`, `node tests/vault.js`, `node tests/dav.js`.
