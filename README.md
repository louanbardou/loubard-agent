# Loubard Agent

**My own agent, on my own server.** It chats, plans, runs code in a sandbox, publishes small apps, creates virtual machines and, when I allow it, runs commands on the host, up to root. I drive it from a browser or my iPhone.

I'm Louan Bardou. I started this project, set its constraints, made the design calls, and run it on my own hardware. This repository is what I learned, cleaned up so that you can reuse it. [Version française](README.fr.md).

> **Read [docs/SECURITY.md](docs/SECURITY.md) before installing.** One password can give root on the server. It is built for a single user.

![Conversation](docs/screenshots/02-chat.png)

*Screenshots use demo data and a scripted stand-in for the model. The interface is in French.*

## Why I built it

I wanted to run a 27B open-weight model whenever I liked without paying for a GPU all month. Once that worked, a chat window was not enough: I wanted it to do things on my server, from my phone, and keep working after I closed the screen.

## How it moved forward

| 2026 | Step | What pushed me to it |
|---|---|---|
| 20 Nov | Qwen3.8-27B on a rented RunPod GPU: image, scripts, watchdog | Use a large model without a fixed cost |
| 21 Nov | Web chat with tools in a Docker sandbox | A model is more useful when it can act |
| 22 Nov | First real GPU runs: about 58 tokens/s on an A40 | Fakes had passed; real hardware had to confirm |
| 11 Dec | Publishing apps, virtual machines | Keep what the agent builds, not only its answers |
| 13 Dec | Loop breaker, search in past work | The model could repeat itself and lose earlier work |
| 22 Dec | A separate copy with a "root" tick box | Build tools on the server without touching the working chat |
| 23 Dec | Loubard Agent: Claude as second engine, iPhone app, projects, long tasks, memory, self-update | Use it daily, away from my desk |

## The calls I made

- **No GPU pod starts without my go-ahead.** While building, everything ran against fake servers; idle pods stop after 15 minutes.
- **The sandbox is not optional.** The model reads untrusted web pages and can run commands.
- **Root is a tick box per conversation, with no second password.** I chose convenience on a single-user machine, and wrote down what it costs.
- **Copy before changing.** The root-capable agent is a fork, so the first app kept working.
- **The agent may edit itself, but cannot break itself.** A separate service tests each version and rolls back.
- **My memory stays in plain Markdown.** Each external agent gets its own key, and a new key sees nothing.

Reasoning and trade-offs: [docs/DECISIONS.md](docs/DECISIONS.md).

## What broke, and the fix

| Problem | Fix |
|---|---|
| Image build failed at link time on a machine without a GPU | Let CUDA driver symbols resolve at run time |
| Words appeared twice or three times on the phone | One stream per message |
| Creating a project failed on iPhone | Native `prompt()` replaced by in-page dialogs |
| A broken self-edit would have taken the rollback down with it | Updater moved to its own service; broken test versions were reverted in about 40 s |

## Open items

- Keep the Claude subscription token out of reach of sandboxed code.
- Run the installer end to end on a fresh server.
- Exercise what has not been yet: compaction of a very long history, fallback to another GPU, a real external agent over MCP.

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

## About this copy

It comes from my private instance: personal data, domain names and paths were removed, and a backend specific to my school's machines was left out. The tests in `tests/` pass on Linux and the sandbox image builds, but `deploy/server_setup.sh` was rewritten for this repository and **has not been run end to end**. Read it before running it.

Plain Node.js with no npm dependencies for the server, vanilla JavaScript for the interface, Docker for isolation. Code comments and prompts are mostly in French; `businessagent` in paths is the project's first name.

## License

MIT, © 2026 Louan Bardou. Third-party files are listed in [NOTICE](NOTICE).
