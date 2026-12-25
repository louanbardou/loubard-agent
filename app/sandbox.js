// Bac à sable : un conteneur Docker par conversation. Rien de ce que le modèle exécute ne tourne sur l'hôte.
const { spawn, execFile } = require('child_process');
const fs = require('fs'), path = require('path');
const store = require('./store'), apps = require('./apps');
const IMAGE = process.env.SANDBOX_IMAGE || 'unlimited-sandbox';
const NET = process.env.SANDBOX_NET || 'sbxnet';
const CLAUDE_BIN = process.env.CLAUDE_BIN || '/usr/local/bin/claude'; // mode Claude Code (test) : binaire + proxy/skills/hooks montés en lecture seule
const IDLE_MS = 20 * 60e3, OUT_CAP = 400e3;
const used = new Map(), pinned = new Set();
const name = id => 'bsbx-' + id;
// les projets (un dossier par outil) : mêmes fichiers dans le bac à sable (/projects) et sur le serveur
const PROJECTS = process.env.PROJECTS_DIR || '/srv/businessagent/projects';
const docker = (args, ms = 30000) => new Promise(r => execFile('docker', args, { timeout: ms }, (e, so, se) => r({ code: e ? (e.code || 1) : 0, out: so, err: se })));

// /apps : la racine est en lecture seule, seuls src/ et data/ de chaque app sont modifiables
function appMounts() {
  const real = apps.names().filter(n => ['', 'src', 'data'].every(d => { try { return fs.lstatSync(path.join(apps.wdir(n), d)).isDirectory(); } catch (_) { return false; } }));
  const args = ['-v', store.SHARED + ':/shared', '-v', apps.WORK + ':/apps:ro'];
  for (const n of real) for (const d of ['src', 'data']) args.push('-v', `${path.join(apps.wdir(n), d)}:/apps/${n}/${d}`);
  const pj = fs.existsSync(PROJECTS); if (pj) args.push('-v', PROJECTS + ':/projects');
  const cc = fs.existsSync(CLAUDE_BIN) ? ['-v', CLAUDE_BIN + ':/opt/cc/claude:ro', '-v', path.join(__dirname, 'cc') + ':/opt/cc/lib:ro'] : [];
  return { args: [...args, ...cc], sig: 'shared:' + (pj ? 'projects:' : '') + real.join(',') + (cc.length ? ':cc1' : '') };
}
async function ensure(id) {
  used.set(id, Date.now());
  if (pinned.has(id)) return; // Claude tourne dans ce conteneur : de nouveaux montages attendront le tour suivant
  const mounts = appMounts();
  const st = await docker(['inspect', '-f', '{{.State.Running}} {{index .Config.Labels "uapps"}}', name(id)]);
  if (st.code === 0 && st.out.trim() === 'true ' + mounts.sig) return;
  if (st.code === 0) await docker(['rm', '-f', name(id)]);
  const r = await docker(['run', '-d', '--name', name(id), '--network', NET, '--user', '1000:1000', '-e', 'HOME=/workspace/.home',
    '-e', 'PYTHONUNBUFFERED=1', '-v', store.ws(id) + ':/workspace', '--memory', '4g', '--memory-swap', '4g', '--cpus', '2', '--pids-limit', '512',
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--label', 'business=1', '--label', 'uapps=' + mounts.sig, ...mounts.args, IMAGE, 'sleep', 'infinity'], 60000);
  if (r.code !== 0) throw new Error('bac à sable indisponible : ' + (r.err || r.out).slice(0, 300));
}

// Exécute une commande ; renvoie { code, out, timedOut }. signal = AbortSignal pour le bouton Stop.
async function run(id, cmd, { timeoutS = 120, stdin = null, env = {}, signal } = {}) {
  await ensure(id);
  const t = Math.max(1, Math.min(600, timeoutS | 0));
  const args = ['exec', '-i']; for (const [k, v] of Object.entries(env)) args.push('-e', k + '=' + v);
  const pj = (store.meta(id) || {}).project; args.push('-w', pj && fs.existsSync(path.join(PROJECTS, pj)) ? '/projects/' + pj : '/workspace', name(id), 'timeout', '-k', '5', String(t), 'bash', '-c', cmd);
  return new Promise(res => {
    const c = spawn('docker', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', over = false;
    const add = d => { if (out.length < OUT_CAP) out += d; else over = true; };
    c.stdout.on('data', add); c.stderr.on('data', add);
    if (stdin != null) c.stdin.end(stdin); else c.stdin.end();
    const kill = () => { try { c.kill('SIGKILL'); } catch (_) {} docker(['exec', name(id), 'pkill', '-9', '-u', '1000', '-f', 'timeout -k 5']).catch(() => {}); };
    if (signal) { if (signal.aborted) kill(); else signal.addEventListener('abort', kill, { once: true }); }
    c.on('close', code => { used.set(id, Date.now()); res({ code, out: out + (over ? '\n[sortie coupée à 400 Ko]' : ''), timedOut: code === 124 || code === 137 }); });
    c.on('error', e => res({ code: 1, out: String(e) }));
  });
}
async function stop(id) { used.delete(id); await docker(['rm', '-f', name(id)]); }
async function reap() {
  for (const [id, t] of used) if (Date.now() - t > IDLE_MS && !pinned.has(id)) { await stop(id); }
}
async function cleanupAll() { const r = await docker(['ps', '-aq', '--filter', 'label=business=1']); const ids = r.out.split('\n').filter(Boolean); if (ids.length) await docker(['rm', '-f', ...ids]); }
setInterval(() => reap().catch(() => {}), 5 * 60e3).unref();
const pin = (id, on) => on ? pinned.add(id) : pinned.delete(id);
module.exports = { pin, run, ensure, stop, cleanupAll };
