# Loubard Agent

A self-hosted agent that works on your own server: it chats, plans, runs code in a sandbox, publishes small apps, creates virtual machines and, when you allow it, runs commands on the host, up to root. It is driven from a browser or a small iPhone app.

The model is either Claude (through the Claude Code CLI and your own subscription) or an open-weight Qwen model on a GPU pod rented by the second. You can switch in the middle of a conversation.

Plain Node.js with no npm dependencies for the server, vanilla JavaScript for the interface, Docker for isolation. [Version française](README.fr.md).

> **Read [docs/SECURITY.md](docs/SECURITY.md) before installing.** One password can give root on the server. This is a personal project, built for a single user.

![Conversation](docs/screenshots/02-chat.png)

*All screenshots use demo data and a scripted stand-in for the model. The interface is in French.*

## What it does

| | |
|---|---|
| **Agent loop** | Server side, so closing the tab does not stop the work. Plan tool, sub-agents, loop detection, context compaction, a check that the agent did not stop too early, long-task mode that relaunches itself. |
| **Sandbox** | One Docker container per conversation. Internet yes; host, LAN and VPN blocked. |
| **Server access** | `host_exec` asks for approval of the exact command, unless the conversation's "root" box is ticked. |
| **Apps and VMs** | Publish static or server apps behind a gateway; create LXD virtual machines. |
| **Projects and skills** | One folder per project with its `CLAUDE.md`; reusable how-to notes. |
| **Memory** | A Markdown vault (Obsidian-compatible) with one key per external agent, limited to folders. MCP and WebDAV. |
| **Self-update** | The agent can edit its own interface and server; a separate service tests, deploys and rolls back. |
| **GPU pod** | Start/stop from the sidebar, fallback across GPU types, automatic shutdown when idle. |

| Approval of a server command | Agent keys for the memory vault |
|---|---|
| ![Approval](docs/screenshots/03-approval.png) | ![Keys](docs/screenshots/07-agent-keys.png) |

<p><img src="docs/screenshots/09-mobile-chat.png" width="260" alt="Mobile view"> <img src="docs/screenshots/10-mobile-menu.png" width="260" alt="Mobile menu"></p>

## Quick start

On an Ubuntu server with Docker and Node 20+:

```bash
git clone https://github.com/louanbardou/loubard-agent.git && cd loubard-agent
deploy/init_env.sh                 # choose a long password
sudo PUBLIC_URL=https://agent.example.com bash deploy/server_setup.sh
```

The interface listens on `127.0.0.1:3050/businessagent/`. Put an HTTPS reverse proxy in front of it. Then connect a model: [docs/INSTALL.md](docs/INSTALL.md).

## Documentation

- [How it works](docs/ARCHITECTURE.md)
- [Why it is built this way](docs/DECISIONS.md)
- [Installation and configuration](docs/INSTALL.md)
- [Security model and known limits](docs/SECURITY.md)
- [The GPU pod](pod/README.md)

## Status

This repository is a cleaned copy of a private instance: personal data, domain names and paths were removed, and a backend specific to the author's school machines was left out.

- The automated tests in `tests/` pass on Linux, and the sandbox image builds.
- `deploy/server_setup.sh` was rewritten for this repository and **has not been run end to end on a fresh server**. Read it before running it.
- Never exercised in the original either: compaction of a very long history, fallback to another GPU, a real external agent connected over MCP.

Code comments and prompts are mostly in French. The internal name `businessagent` (paths, services) is the project's first name.

## License

MIT, © 2026 Louan Bardou. Third-party files are listed in [LICENSE](LICENSE).
