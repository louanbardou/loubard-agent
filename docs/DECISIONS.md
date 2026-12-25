# Why it is built this way

Each entry gives the constraint, the choice and what it costs.

## A rented GPU rather than a permanent one
The goal was to run a 27B model on demand without a fixed cost. Pods are billed by the second, shut down after 15 idle minutes or 4 hours, and the watchdog retries until the stop is confirmed. The RunPod v2 API accepts one GPU type per pod, so the fallback from one card to the next is done in `pod/deploy/deploy_pod.sh`. Without a network volume, any datacentre can be used, but the model is downloaded again at each start (5 to 10 minutes). One measurement on an A40 gave about 58 tokens per second.

## The loop lives on the server
Closing the tab or locking the phone must not interrupt a task. The browser only holds a session cookie; API keys stay on the server.

## One container per conversation
The model reads untrusted web pages and can run commands. What it runs by default never touches the host: dropped capabilities, resource limits, no keys inside (except in Claude mode, see [SECURITY.md](SECURITY.md)), and a firewall blocking host, LAN and VPN.

## A separate root service
The web process has access to Docker, so it cannot be the place that decides who is root. A small service, installed outside the repository's code path, keeps the state of each "root" box and runs commands either as an unprivileged user or as root. The agent cannot tick the box.

## Root is a tick box, without a second password
A deliberate trade of safety for convenience on a single-user server. Unticked, every command is shown and needs a click.

## Guardrails against a smaller model's habits
A 27B model tends to repeat itself, announce actions without doing them or stop after a plan. The loop detection, the reminders and the end-of-task check were added for these cases. In one later trial Qwen also changed something it had not been asked to change while editing the app, so reading the diff before approving remains advisable.

## Claude as a second engine
Some tasks suit a stronger model. Claude Code runs in the same sandbox and reaches the server through the same gate, so the approval rules do not depend on the engine.

## The iPhone app is only a window
It is a WKWebView, so changes to the interface need no rebuild. Native code handles downloads, previews and a one-year session.

## The updater is separate from what it updates
The agent may edit the app. A version that breaks it would also break any rollback living inside it, so another service checks syntax and tests, swaps the code when no answer is running, loads the page in a headless browser and restores the previous version on failure. It also serves a rescue page. In trials, broken versions were reverted in about 40 seconds.

## Memory as plain Markdown with one key per agent
Notes stay readable and editable without the app, with git history. A new key sees nothing until folders are chosen; keys are stored hashed and every access is logged.

## Lessons from phone use
Duplicated words came from two streams attached to the same message; only one is now allowed. Native `prompt()` dialogs are blocked in some web views, so dialogs are drawn in the page. Long tool output is folded, and the agent says in one sentence what it is about to do.
