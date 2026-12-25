#!/usr/bin/env node
// Déployeur indépendant de businessagent-web : applique les versions approuvées, revient en arrière si l'app ne répond plus,
// et sert la page de secours /businessagent-secours. Installé hors du code de l'app : l'agent ne peut pas le modifier.
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), http = require('http');
const { execFileSync, execFile } = require('child_process');
const run = require('util').promisify(execFile); // asynchrone : la page de secours répond pendant les tests
const lib = require('./selfupdate-lib'), uiCheck = require('./selfupdate-uicheck');
const LIVE = process.env.LIVE || path.join(os.homedir(), 'Projects', 'businessagent');
const STATE = path.join(LIVE, 'data', 'deploy'), GIT = path.join(STATE, 'history.git');
const APP_PORT = +(process.env.APP_PORT || 3050), PORT = +(process.env.PORT || 3052);
const RESTART = (process.env.RESTART_CMD || 'sudo -n /usr/bin/systemctl restart businessagent-web').split(' ');
const BASE = '/businessagent-secours';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const env = () => Object.fromEntries(fs.readFileSync(path.join(LIVE, 'app', '.web.env'), 'utf8').split('\n').map(l => /^([A-Z_]+)=(.*)$/.exec(l.trim())).filter(Boolean).map(m => [m[1], m[2].replace(/^['"]|['"]$/g, '')]));
const hmac = s => crypto.createHmac('sha256', Buffer.from(env().SESSION_SECRET, 'hex')).update(s).digest('base64url');

fs.mkdirSync(path.join(STATE, 'queue'), { recursive: true }); fs.mkdirSync(path.join(STATE, 'results'), { recursive: true });
const git = (args, tree = LIVE) => execFileSync('git', ['--git-dir=' + GIT, '--work-tree=' + tree, ...args], { cwd: tree, encoding: 'utf8' });
if (!fs.existsSync(GIT)) { execFileSync('git', ['init', '-q', '--bare', GIT]); execFileSync('git', ['--git-dir=' + GIT, 'config', 'core.bare', 'false']); }
function commit(msg) { // enregistre l'état en ligne (y compris ce qui a été déployé autrement)
  git(['add', '-A', '-f', '--', ...lib.TREES.filter(t => fs.existsSync(path.join(LIVE, t))), ':(exclude,glob)**/*.env', ':(exclude,glob)**/deploy.log', ':(exclude,glob)**/*.tmp-su']);
  if (git(['status', '--porcelain', '--untracked-files=no']).split('\n').some(l => /^[MADR]/.test(l))) git(['-c', 'user.name=deployer', '-c', 'user.email=deployer@localhost', 'commit', '-q', '-m', msg]);
  return git(['rev-parse', 'HEAD']).trim();
}
const versions = () => { try { return git(['log', '-30', '--format=%H%x09%cI%x09%s']).trim().split('\n').map(l => l.split('\t')); } catch (_) { return []; } };
function filesOf(sha) {
  const t = fs.mkdtempSync(path.join(os.tmpdir(), 'su-v-')), e = { ...process.env, GIT_INDEX_FILE: t + '.idx' };
  try { const g = a => execFileSync('git', ['--git-dir=' + GIT, '--work-tree=' + t, ...a], { cwd: t, env: e }); g(['read-tree', sha]); g(['checkout-index', '-a', '-f']); return lib.read(t); }
  finally { fs.rmSync(t, { recursive: true, force: true }); fs.rmSync(t + '.idx', { force: true }); }
}

async function healthy() {
  const get = async (p, cookie) => { const r = await fetch(`http://127.0.0.1:${APP_PORT}/businessagent${p}`, { headers: cookie ? { cookie } : {}, signal: AbortSignal.timeout(5000) }); return { status: r.status, text: await r.text() }; };
  const check = async () => {
    const e = String(Date.now() + 60e3), cookie = `ba_session=${e}.${hmac(e)}`;
    const home = await get('/'); if (home.status !== 200 || !home.text.includes('app.js')) throw new Error('page d\'accueil ' + home.status);
    if ((await get('/static/app.js')).status !== 200) throw new Error('app.js introuvable');
    for (const p of ['/api/convs', '/api/projects', '/api/skills']) { const r = await get(p, cookie); if (r.status !== 200) throw new Error(p + ' → ' + r.status); JSON.parse(r.text); }
  };
  // le démarrage peut prendre du temps (20 essais) ; une fois l'app debout, une page cassée est jugée en 2 essais
  let last; for (let i = 0, up = 0; i < 20 && up < 2; i++) {
    await sleep(1000);
    try { await check(); up++; await sleep(5000); await check(); const e = String(Date.now() + 120e3); await uiCheck(APP_PORT, `${e}.${hmac(e)}`); return null; }
    catch (e) { last = e.message; }
  }
  return last || 'pas de réponse';
}
const restart = () => execFileSync(RESTART[0], RESTART.slice(1), { stdio: 'ignore', timeout: 60000 });
const busy = () => { const d = path.join(LIVE, 'data', 'convs'); try { return fs.readdirSync(d).some(c => { try { return JSON.parse(fs.readFileSync(path.join(d, c, 'meta.json'), 'utf8')).running === true; } catch (_) { return false; } }); } catch (_) { return false; } };

// met `want` en ligne ; si l'app ne répond plus, remet la version précédente
async function swap(want, label) {
  const before = commit('état en ligne avant : ' + label);
  let err; try { lib.sync(LIVE, want); restart(); err = await healthy(); } catch (e) { err = e.message; }
  if (!err) { commit(label); return { ok: true }; }
  lib.sync(LIVE, filesOf(before)); restart(); const again = await healthy();
  return { ok: false, err, restored: !again, again };
}
// vérifications avant mise en ligne : syntaxe, JSON, et les tests DE LA VERSION EN LIGNE contre le code proposé
async function validate(dir) {
  const files = lib.read(dir);
  for (const [k] of files) { if (/\.js$/.test(k) && !/\.min\.js$/.test(k)) await run(process.execPath, ['--check', path.join(dir, k)]); if (/\.json$/.test(k)) JSON.parse(files.get(k)); }
  const t = fs.mkdtempSync(path.join(os.tmpdir(), 'su-t-'));
  try {
    const live = lib.read(LIVE); lib.write(t, new Map([...[...files].filter(([k]) => k.startsWith('app/')), ...[...live].filter(([k]) => k.startsWith('tests/'))]));
    for (const d of ['root', 'clean', 'sandbox']) if (fs.existsSync(path.join(LIVE, d))) fs.cpSync(path.join(LIVE, d), path.join(t, d), { recursive: true }); // dossiers fixes dont le code a besoin
    fs.mkdirSync(t + '/home');
    for (const test of ['tests/root_e2e.js', 'tests/skills.js']) if (fs.existsSync(path.join(t, test))) await run(process.execPath, [test], { cwd: t, timeout: 180000, maxBuffer: 2e7, env: { PATH: process.env.PATH, HOME: t + '/home' } });
  } finally { fs.rmSync(t, { recursive: true, force: true }); }
}

let working = false;
async function tick() {
  if (working) return;
  const q = path.join(STATE, 'queue'), f = fs.readdirSync(q).filter(x => x.endsWith('.json')).sort()[0]; if (!f) return;
  let r; try { r = JSON.parse(fs.readFileSync(path.join(q, f), 'utf8')); } catch (_) { fs.rmSync(path.join(q, f)); return; }
  if (!/^[a-z0-9]{8,30}$/.test(r.id)) { fs.rmSync(path.join(q, f)); return; }
  if (busy() && Date.now() - r.ts < 30 * 60e3) return; // jamais pendant une réponse
  working = true; const dir = path.join(STATE, 'cand', r.id); let ok = false, message;
  try {
    if (busy()) throw new Error('une réponse était encore en cours après 30 min');
    if (lib.hash(lib.read(LIVE)) !== r.base) throw new Error('la version en ligne a changé entre-temps : relance app_workspace');
    try { await validate(dir); } catch (e) { throw new Error('tests refusés : ' + String((e.stdout || '') + (e.stderr || '') || e.message).split('\n').filter(l => /ÉCHEC|Error|error/.test(l)).slice(0, 5).join(' | ').slice(0, 600)); }
    for (let i = 0; busy() && i < 600; i++) await sleep(3000);
    const s = await swap(lib.read(dir), r.note || r.files.join(', '));
    ok = s.ok;
    message = s.ok ? `Nouvelle version de l'app en ligne (${r.files.join(', ')}). Recharge la page pour la voir.` : `La nouvelle version ne répondait pas (${s.err}) : ${s.restored ? 'ancienne version remise, l\'app fonctionne' : 'RETOUR EN ARRIÈRE INCOMPLET (' + s.again + '), ouvre /businessagent-secours'}.`;
  } catch (e) { message = 'Mise en ligne refusée, rien n\'a changé. ' + e.message; }
  fs.writeFileSync(path.join(STATE, 'results', r.id + '.json'), JSON.stringify({ conv: r.conv, ok, message }));
  console.log(message); fs.rmSync(path.join(q, f), { force: true }); fs.rmSync(dir, { recursive: true, force: true }); working = false;
}
setInterval(() => tick().catch(e => { console.error(e.message); working = false; }), 3000);

// ---------- page de secours ----------
const fails = new Map();
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const page = (res, body, code = 200, extra = {}) => { res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'", ...extra }); res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Secours Loubard Agent</title><style>body{font:15px system-ui;max-width:520px;margin:24px auto;padding:0 14px}button,input{font:inherit;padding:8px 12px}li{display:flex;gap:8px;justify-content:space-between;align-items:center;padding:6px 0;border-bottom:1px solid #ddd}ul{padding:0}small{color:#777}</style><h2>Secours</h2>${body}`); };
const authed = req => { const m = /(?:^|; )ba_secours=(\d+)\.([\w-]+)/.exec(req.headers.cookie || ''); if (!m || +m[1] < Date.now()) return false; const a = Buffer.from(hmac('secours' + m[1])), b = Buffer.from(m[2]); return a.length === b.length && crypto.timingSafeEqual(a, b); };
const checkPw = pw => { const [, salt, hex] = env().APP_PASSWORD_HASH.split('$'); const h = crypto.scryptSync(pw, salt, 32), t = Buffer.from(hex, 'hex'); return h.length === t.length && crypto.timingSafeEqual(h, t); };
let last = '';
http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname.replace(/\/$/, '');
  if (!p.startsWith(BASE)) { res.writeHead(404); return res.end(); }
  let body = ''; req.on('data', c => { body += c; if (body.length > 4000) req.destroy(); });
  req.on('end', async () => {
    try {
      const sub = p.slice(BASE.length), f = new URLSearchParams(body), back = () => { res.writeHead(303, { location: BASE }); res.end(); };
      if (req.method === 'POST') { const o = req.headers.origin; if (o && new URL(o).host !== req.headers.host) return page(res, 'Origine refusée', 403); }
      if (sub === '/login' && req.method === 'POST') {
        const ip = req.headers['cf-connecting-ip'] || req.socket.remoteAddress, a = (fails.get(ip) || []).filter(t => Date.now() - t < 600e3); fails.set(ip, a);
        if (a.length >= 5) return page(res, 'Trop d\'essais, réessaie dans 10 min.', 429);
        if (!checkPw(f.get('password') || '')) { a.push(Date.now()); return page(res, 'Mot de passe incorrect. <a href="' + BASE + '">Retour</a>', 401); }
        const e = String(Date.now() + 3600e3); res.writeHead(303, { location: BASE, 'set-cookie': `ba_secours=${e}.${hmac('secours' + e)}; Path=${BASE}; HttpOnly; Secure; SameSite=Strict; Max-Age=3600` }); return res.end();
      }
      if (!authed(req)) return page(res, `<form method="post" action="${BASE}/login"><input type="password" name="password" placeholder="Mot de passe" autocomplete="current-password"> <button>Entrer</button></form>`);
      if (req.method === 'POST' && sub === '/restart') { restart(); last = (await healthy()) || 'App redémarrée : elle répond.'; return back(); }
      if (req.method === 'POST' && sub === '/restore') {
        const v = f.get('v'); if (working) { last = 'Une mise en ligne est en cours, réessaie.'; return back(); }
        if (!versions().some(x => x[0] === v)) return page(res, 'Version inconnue', 400);
        working = true; try { const s = await swap(filesOf(v), 'retour à la version ' + v.slice(0, 7)); last = s.ok ? 'Version restaurée, l\'app répond.' : 'Cette version ne répond pas (' + s.err + ') : version précédente remise.'; } finally { working = false; } return back();
      }
      page(res, `<p>${esc(last)}</p><form method="post" action="${BASE}/restart"><button>Redémarrer l'app</button></form><h3>Revenir à une version</h3><ul>${versions().map(([h, d, s]) => `<li><span>${esc(new Date(d).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' }))}<br><small>${esc(s)}</small></span><form method="post" action="${BASE}/restore"><input type="hidden" name="v" value="${h}"><button>Restaurer</button></form></li>`).join('') || '<li>Aucune version enregistrée</li>'}</ul><p><a href="/businessagent/">Ouvrir l'app</a></p>`);
    } catch (e) { console.error(e.message); working = false; page(res, 'Erreur : ' + esc(e.message), 500); }
  });
}).listen(PORT, '127.0.0.1', () => console.log('déployeur et secours sur 127.0.0.1:' + PORT));
try { commit('version en ligne au démarrage du déployeur'); } catch (e) { console.error('historique :', e.message); }
