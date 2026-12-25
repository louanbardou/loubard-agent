// Apps publiées par la passerelle (app/apps-gateway.js).
//   data/apps/work/<nom>/{src,data}   écrit par l'agent (monté dans le bac à sable sous /apps)
//   data/apps/sys/<nom>/              état, versions publiées, journaux : JAMAIS monté en écriture par l'agent
const fs = require('fs'), path = require('path');
const { execFile } = require('child_process');

// registre des apps, lu par la passerelle
const ROOT = process.env.APPS_ROOT || process.env.UNLIMITED_ROOT || path.resolve(__dirname, '..');
const BASE = path.join(ROOT, 'data', 'apps');
const WORK = path.join(BASE, 'work'), SYS = path.join(BASE, 'sys'), BACKUPS = path.join(BASE, 'backups'), TRASH = path.join(BASE, 'trash');
for (const d of [WORK, SYS, BACKUPS, TRASH]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });

const IMAGE = process.env.APP_IMAGE || process.env.SANDBOX_IMAGE || 'unlimited-sandbox';
const PREFIX = process.env.APP_PREFIX || 'uapp-';
const NET_CLOSED = process.env.APP_NET || 'appnet', NET_OPEN = process.env.APP_NET_OPEN || 'appnet-inet';
const APP_MAX = +(process.env.APP_MAX_BYTES || 500e6), ALL_MAX = +(process.env.APPS_MAX_BYTES || 20e9), SERVERS_MAX = +(process.env.APPS_MAX_SERVERS || 5);
const PUBLIC_URL = process.env.APPS_URL || 'http://127.0.0.1:3031';
const RESERVED = new Set(['api', 'login', 'logout', 'static', 'www']);

const okName = n => typeof n === 'string' && /^[a-z0-9][a-z0-9-]{1,29}$/.test(n) && !RESERVED.has(n);
const wdir = n => path.join(WORK, n), sdir = n => path.join(SYS, n);
const vdir = (n, v) => path.join(sdir(n), 'v', String(v));
const rj = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return d; } };
const state = n => okName(n) ? rj(path.join(sdir(n), 'state.json'), null) : null;
const save = (n, s) => { const f = path.join(sdir(n), 'state.json'), t = f + '.' + process.pid + '.tmp'; fs.writeFileSync(t, JSON.stringify(s)); fs.renameSync(t, f); };
const need = n => { const s = state(n); if (!s) throw new Error('app inconnue : ' + n); return s; };
const names = () => fs.readdirSync(SYS).filter(n => state(n)).sort();

const docker = (args, ms = 60000) => new Promise(r => execFile('docker', args, { timeout: ms, maxBuffer: 4e6 }, (e, so, se) => r({ code: e ? (e.code || 1) : 0, out: so, err: se })));

const locks = new Map(); // une seule opération à la fois par app
async function locked(n, fn) {
  const prev = locks.get(n) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn); locks.set(n, next);
  try { return await next; } finally { if (locks.get(n) === next) locks.delete(n); }
}

function size(dir) { // sans suivre les liens
  let n = 0, ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return 0; }
  for (const e of ents) { const p = path.join(dir, e.name); if (e.isDirectory()) n += size(p); else { try { n += fs.lstatSync(p).size; } catch (_) {} } }
  return n;
}
const SKIP = new Set(['.git', 'node_modules', '__pycache__', '.venv']);
function copyTree(from, to) { // fichiers et dossiers réels seulement : les liens symboliques sont ignorés
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) copyTree(a, b); else if (e.isFile()) fs.copyFileSync(a, b, fs.constants.COPYFILE_EXCL);
  }
}

function manifest(n, code) {
  let m = {};
  const f = path.join(code, 'app.json');
  if (fs.existsSync(f)) { try { m = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { throw new Error('app.json invalide : ' + e.message); } }
  const type = m.type || 'static';
  if (!['static', 'server'].includes(type)) throw new Error('app.json : "type" vaut "static" ou "server"');
  const start = String(m.start || '');
  if (type === 'server' && !start) throw new Error('app.json : "start" est requis pour une app serveur');
  if (type === 'static' && !fs.existsSync(path.join(code, 'index.html'))) throw new Error('src/index.html manquant');
  if (start.length > 500) throw new Error('app.json : "start" trop long');
  const tasks = (Array.isArray(m.tasks) ? m.tasks : []).slice(0, 10).map(t => {
    const x = { name: String(t.name || ''), command: String(t.command || '') };
    if (!/^[\w-]{1,30}$/.test(x.name) || !x.command || x.command.length > 500) throw new Error('app.json : tâche invalide (name, command)');
    if (/^([01]\d|2[0-3]):[0-5]\d$/.test(t.daily || '')) x.daily = t.daily;
    else if (+t.every_minutes >= 5) x.every_minutes = Math.floor(+t.every_minutes);
    else throw new Error(`app.json : tâche ${x.name} : "daily": "HH:MM" ou "every_minutes" (5 minimum)`);
    return x;
  });
  return { type, start, tasks, network: !!m.network, title: String(m.title || n).slice(0, 80), description: String(m.description || '').slice(0, 200) };
}

// options communes à tout conteneur qui exécute le code d'une app
function limits(n, s, ver, extra = []) {
  const v = vdir(n, ver);
  return ['--network', s.network ? NET_OPEN : NET_CLOSED, '--user', '1000:1000', '--read-only', '--tmpfs', '/tmp:size=64m',
    '--memory', '512m', '--memory-swap', '512m', '--cpus', '0.5', '--pids-limit', '128', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
    '--log-opt', 'max-size=1m', '--log-opt', 'max-file=2',
    '-v', path.join(v, 'code') + ':/app:ro', '-v', path.join(v, 'deps') + ':/deps:ro', '-v', path.join(wdir(n), 'data') + ':/data', '-w', '/app',
    '-e', 'HOME=/tmp', '-e', 'PORT=8000', '-e', 'DATA_DIR=/data', '-e', 'BASE_PATH=/' + n, '-e', 'PYTHONPATH=/deps/py', '-e', 'PYTHONUNBUFFERED=1', ...extra];
}
// les montages doivent désigner de vrais dossiers (jamais un lien vers l'hôte)
function checkDirs(n) {
  for (const d of [wdir(n), path.join(wdir(n), 'src'), path.join(wdir(n), 'data')]) {
    if (!fs.lstatSync(d).isDirectory()) throw new Error('dossier invalide : ' + d);
  }
}

const cname = n => PREFIX + n;
async function startContainer(n) {
  const s = need(n); const m = s.versions?.[s.release];
  await docker(['rm', '-f', cname(n)]);
  if (!m || m.type !== 'server' || !s.enabled) return;
  checkDirs(n);
  const r = await docker(['run', '-d', '--name', cname(n), '--label', 'unlimited-app=1', '--restart', 'unless-stopped', ...limits(n, s, s.release), IMAGE, 'bash', '-c', m.start]);
  if (r.code) throw new Error('démarrage impossible : ' + (r.err || r.out).slice(0, 300));
}

function create(n) {
  if (!okName(n)) throw new Error('nom invalide : 2 à 30 caractères parmi a-z, 0-9 et « - » (api, login, logout, static et www sont réservés)');
  if (state(n)) return { name: n, existed: true };
  for (const d of [path.join(wdir(n), 'src'), path.join(wdir(n), 'data', 'public')]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(sdir(n), 'logs'), { recursive: true, mode: 0o700 });
  save(n, { name: n, created: Date.now(), updated: Date.now(), public: false, network: false, enabled: false, release: 0, prev: 0, pending: 0, versions: {} });
  return { name: n, existed: false };
}

function prune(n, s) {
  const keep = new Set([s.release, s.prev, s.pending].filter(Boolean).map(String));
  for (const v of Object.keys(s.versions)) if (!keep.has(v)) { delete s.versions[v]; fs.rmSync(vdir(n, v), { recursive: true, force: true }); }
}
async function activate(n, ver) {
  const s = need(n);
  if (s.versions[ver].type === 'server') {
    const running = names().filter(x => x !== n).filter(x => { const y = state(x); return y.enabled && y.versions[y.release]?.type === 'server'; });
    if (running.length >= SERVERS_MAX) throw new Error(`limite de ${SERVERS_MAX} apps serveur actives atteinte (arrêtes-en une)`);
  }
  if (s.release !== ver) s.prev = s.release;
  s.release = ver; if (s.pending === ver) s.pending = 0; s.enabled = true; s.updated = Date.now();
  prune(n, s); save(n, s); await startContainer(n);
}

async function install(n, ver) {
  const code = path.join(vdir(n, ver), 'code'), deps = path.join(vdir(n, ver), 'deps');
  const steps = [];
  if (fs.existsSync(path.join(code, 'requirements.txt'))) steps.push('pip install --no-cache-dir --disable-pip-version-check --target /deps/py -r requirements.txt');
  if (fs.existsSync(path.join(code, 'package.json'))) steps.push('npm install --omit=dev --no-audit --no-fund');
  if (!steps.length) return;
  const name = cname(n) + '-build';
  await docker(['rm', '-f', name]);
  const r = await docker(['run', '--rm', '--name', name, '--network', NET_OPEN, '--user', '1000:1000', '--memory', '1g', '--cpus', '1', '--pids-limit', '256',
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '-e', 'HOME=/tmp', '-v', code + ':/app', '-v', deps + ':/deps', '-w', '/app',
    IMAGE, 'timeout', '-k', '5', '540', 'bash', '-c', steps.join(' && ')], 600000);
  if (r.code) throw new Error('installation des dépendances échouée :\n' + (r.out + r.err).slice(-1500));
  if (size(vdir(n, ver)) > APP_MAX) throw new Error('code et dépendances au-delà de la limite par app');
}

const publish = n => locked(n, async () => {
  need(n); checkDirs(n);
  if (size(wdir(n)) > APP_MAX) throw new Error(`app trop grosse (limite ${APP_MAX / 1e6} Mo, src + data)`);
  if (size(BASE) > ALL_MAX) throw new Error('espace total des apps dépassé');
  const ver = Date.now(), v = vdir(n, ver);
  try {
    copyTree(path.join(wdir(n), 'src'), path.join(v, 'code'));
    fs.mkdirSync(path.join(v, 'deps'), { recursive: true });
    const m = manifest(n, path.join(v, 'code'));
    await install(n, ver);
    const s = need(n); s.versions[ver] = m;
    if (s.public) { // mise à jour d'une app publique : en attente d'un clic de l'utilisateur
      s.pending = ver; prune(n, s); save(n, s);
      return { name: n, pending: true, url: `${PUBLIC_URL}/${n}/`, manifest: m };
    }
    save(n, s); await activate(n, ver);
    return { name: n, pending: false, url: `${PUBLIC_URL}/${n}/`, manifest: m, networkAsked: m.network && !need(n).network };
  } catch (e) { if (!state(n)?.versions[ver]) fs.rmSync(v, { recursive: true, force: true }); throw e; }
});

// actions réservées à l'utilisateur (interface /unlimited), sauf "stop"
const action = (n, what) => locked(n, async () => {
  const s = need(n);
  if (what === 'public' || what === 'private') { s.public = what === 'public'; save(n, s); }
  else if (what === 'network-on' || what === 'network-off') { s.network = what === 'network-on'; save(n, s); await startContainer(n); }
  else if (what === 'stop') { s.enabled = false; save(n, s); await docker(['rm', '-f', cname(n)]); }
  else if (what === 'start') { if (!s.release) throw new Error('rien à démarrer : l\'app n\'a pas été publiée'); await activate(n, s.release); }
  else if (what === 'confirm') { if (!s.pending) throw new Error('aucune mise à jour en attente'); await activate(n, s.pending); }
  else if (what === 'rollback') { if (!s.prev) throw new Error('pas de version précédente'); await activate(n, s.prev); }
  else if (what === 'delete') {
    await docker(['rm', '-f', cname(n)]);
    const t = path.join(TRASH, n + '-' + Date.now()); fs.mkdirSync(t, { recursive: true });
    fs.renameSync(wdir(n), path.join(t, 'work')); fs.renameSync(sdir(n), path.join(t, 'sys'));
  } else throw new Error('action inconnue');
  return state(n);
});

// exécute un script dans un conteneur jetable, avec le code publié et les données de l'app
async function runJob(n, command, label = 'manuel') {
  const s = need(n); if (!s.release) throw new Error('publie d\'abord l\'app');
  checkDirs(n);
  const r = await docker(['run', '--rm', '--name', `${cname(n)}-job-${Date.now().toString(36)}`, '--label', 'unlimited-app=1', ...limits(n, s, s.release),
    IMAGE, 'timeout', '-k', '5', '600', 'bash', '-c', command], 620000);
  const out = (r.out + r.err).slice(-8000);
  const log = path.join(sdir(n), 'logs', label + '.log');
  try {
    const old = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').slice(-40000) : '';
    fs.writeFileSync(log, old + `\n--- ${new Date().toISOString()} code ${r.code}\n${out}`);
  } catch (_) {}
  return { code: r.code, out };
}

async function logs(n) {
  const s = need(n); const m = s.versions[s.release];
  let out = '';
  if (m?.type === 'server') { const r = await docker(['logs', '--tail', '80', cname(n)]); out += '=== serveur ===\n' + (r.out + r.err).slice(-6000); }
  const dir = path.join(sdir(n), 'logs');
  for (const f of fs.readdirSync(dir)) out += `\n=== ${f} ===\n` + fs.readFileSync(path.join(dir, f), 'utf8').slice(-2000);
  return out.trim() || '(aucun journal)';
}

async function containerState(n) {
  const r = await docker(['inspect', '-f', '{{.State.Status}} {{.RestartCount}}', cname(n)]);
  if (r.code) return { status: 'absent', restarts: 0 };
  const [status, restarts] = r.out.trim().split(' '); return { status, restarts: +restarts };
}
async function containerIp(n) {
  const r = await docker(['inspect', '-f', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}', cname(n)]);
  return r.code ? '' : r.out.trim();
}

async function summary(n) {
  const s = need(n), m = s.versions[s.release] || null, p = s.versions[s.pending] || null;
  let status = !s.release ? 'brouillon' : !s.enabled ? 'arrêtée' : 'en marche';
  if (status === 'en marche' && m.type === 'server') { const c = await containerState(n); if (c.status !== 'running' || c.restarts > 2) status = 'en erreur'; }
  return { name: n, title: m?.title || p?.title || n, description: m?.description || '', type: m?.type || p?.type || '', status, public: s.public, network: s.network,
    networkAsked: !!m?.network && !s.network, pending: !!s.pending, rollback: !!s.prev, published: !!s.release, tasks: m?.tasks || [], updated: s.updated, url: `${PUBLIC_URL}/${n}/` };
}
const list = () => Promise.all(names().map(summary));

module.exports = { ROOT, WORK, SYS, BACKUPS, NET_CLOSED, NET_OPEN, PUBLIC_URL, okName, wdir, sdir, vdir, state, names, create, publish, action, runJob, logs, list, summary, size, docker, cname, containerIp, startContainer, APP_MAX };
