# How it works

```
browser / iPhone app
        │ HTTPS (reverse proxy)
        ▼
app/server.js  127.0.0.1:3050 ── app/agent.js (loop) ──► Claude Code CLI  or  llama-server on a GPU pod
        │                              │
        │                              ├─► docker exec ► one sandbox container per conversation
        │                              └─► unix socket ► root/business-root.js ► host shell
        ├─► data/                conversations, files, keys
        ├─► ~/vault              Markdown memory (git)
        └─► app/apps-gateway.js  127.0.0.1:3031  published apps
deploy/selfupdate-deployer.js  127.0.0.1:3052  deploys, rolls back, rescue page
```

## The loop (`app/agent.js`)

1. The user message and attachments are stored in `data/convs/<id>/`.
2. The model is called in streaming mode with the tool definitions (`app/tools.js`).
3. Tool calls are executed and their results appended; go to 2.
4. With no tool call, the server does not assume the work is finished: it handles a cut or empty answer, an action announced but not performed, asks for one verification pass after long tasks, and lets a second model call judge whether the agent stopped too early.

Around it: repeated calls or errors trigger a "change your approach" message, then a stop; degenerate repetition inside one generation aborts it; when the context is about 55 % full, the older part is summarised; the request and plan are re-sent at each step without being stored.

Events are kept in memory and replayed on reconnection, so the browser can come and go.

## Three engines

| Choice | What drives the task |
|---|---|
| Claude | The Claude Code CLI inside the sandbox, with the server tools exposed through a small MCP bridge (`app/cc/`). |
| Qwen GPU | The loop above, on the pod's OpenAI-compatible API. |
| Qwen + "Code harness" | Claude Code driving the Qwen model through `app/cc/proxy.js`, which adapts the requests. |

## Files

| Path | Role |
|---|---|
| `app/server.js` | HTTP API, login, pod control, downloads |
| `app/tools.js`, `app/sandbox.js` | Tools; containers |
| `app/clean.js`, `clean/clean.py` | Removes metadata from every downloaded file, or refuses the download |
| `app/longrun.js`, `app/history.js`, `app/journal.js` | Long tasks, search in past work, evening journal |
| `app/vault.js`, `app/dav.js` | Memory: MCP with per-folder keys; WebDAV for Obsidian |
| `app/muse*.js` | MCP endpoint and task box for an external agent (here Meta's Muse) |
| `app/apps.js`, `app/apps-gateway.js`, `app/vms.js` | Apps and virtual machines |
| `app/selfupdate*.js`, `deploy/selfupdate-*` | Self-modification with rollback |
| `root/business-root.js` | The only process that runs as root |
| `ios/` | A WKWebView shell |

![Steps of a task](screenshots/04-steps-root.png)
![Projects](screenshots/05-projects.png)
![Skills](screenshots/08-skills.png)
