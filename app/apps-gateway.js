// Passerelle des apps : portail (liste publique), apps privées derrière un mot de passe,
// apps publiques ouvertes. Fait aussi tourner les tâches planifiées, les sauvegardes et le contrôle de taille.
const http = require('http'), net = require('net'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { execFile } = require('child_process');
const apps = require('./apps');

const PORT = +(process.env.APPS_PORT || 3031);
function loadEnv(f) {
  const o = {};
  try { for (const l of fs.readFileSync(f, 'utf8').split('\n')) { const i = l.indexOf('='); if (i > 0 && !l.startsWith('#')) o[l.slice(0, i).trim()] = l.slice(i + 1).trim(); } } catch (_) {}
  return o;
}
const ENV = { ...loadEnv(path.join(apps.ROOT, 'app', '.apps.env')), ...process.env };
const SECRET = Buffer.from(ENV.APPS_SECRET || '', 'hex');
if (SECRET.length < 16 || !ENV.APPS_PASSWORD_HASH) { console.error('APPS_SECRET / APPS_PASSWORD_HASH manquants (app/.apps.env)'); process.exit(1); }

const sign = s => crypto.createHmac('sha256', SECRET).update(s).digest('base64url');
const mkCookie = () => { const e = Date.now() + 7 * 24 * 3600e3; return `${e}.${sign('apps' + e)}`; };
function authed(req) {
  const m = /(?:^|;\s*)apps_session=([^;]+)/.exec(req.headers.cookie || ''); if (!m) return false;
  const [e, s] = m[1].split('.'); if (!e || !s || +e < Date.now()) return false;
  const a = Buffer.from(sign('apps' + e)), b = Buffer.from(s); return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function checkPw(pw) {
  const [, salt, hex] = ENV.APPS_PASSWORD_HASH.split('$');
  const h = crypto.scryptSync(pw, salt, 32), t = Buffer.from(hex, 'hex');
  return h.length === t.length && crypto.timingSafeEqual(h, t);
}
const fails = new Map(); // 5 essais / 10 min / IP
const recent = ip => (fails.get(ip) || []).filter(t => Date.now() - t < 600e3);

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const CSS = `:root{color-scheme:light dark;--bg:#faf9f5;--card:#fff;--tx:#1f1e1b;--mut:#77756d;--bd:#e4e2da;--ac:#c4623f}
@media(prefers-color-scheme:dark){:root{--bg:#1b1a18;--card:#252421;--tx:#ecebe6;--mut:#9a978d;--bd:#3a3934}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--tx);font:15px/1.5 system-ui,sans-serif;padding:28px 18px}
main{max-width:860px;margin:0 auto}header{display:flex;align-items:baseline;gap:12px;margin-bottom:22px}h1{font:600 26px Georgia,serif;margin:0;flex:1}
a{color:inherit}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px}
.card{display:block;background:var(--card);border:1px solid var(--bd);border-radius:14px;padding:16px;text-decoration:none}.card:hover{border-color:var(--ac)}
.card b{display:block;font-size:17px;overflow-wrap:anywhere}.card p{margin:6px 0 10px;color:var(--mut);overflow-wrap:anywhere}.tag{font-size:12px;color:var(--mut)}
.btn{background:none;border:1px solid var(--bd);border-radius:9px;padding:6px 14px;color:inherit;font:inherit;cursor:pointer;text-decoration:none}
form.login{max-width:320px;margin:14vh auto;display:flex;flex-direction:column;gap:10px}input{padding:10px;border:1px solid var(--bd);border-radius:9px;background:var(--card);color:inherit;font:inherit}.err{color:var(--ac);margin:0}`;

function page(res, code, title, inner) {
  res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'" });
  res.end(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${CSS}</style></head><body><main>${inner}</main></body></html>`);
}
const message = (res, code, text) => page(res, code, text, `<header><h1>${esc(text)}</h1><a class="btn" href="/">Toutes les apps</a></header>`);
const redirect = (res, to, headers = {}) => { res.writeHead(303, { location: to, 'cache-control': 'no-store', ...headers }); res.end(); };
const safeNext = n => /^\/[a-z0-9][a-z0-9-]{1,29}\/[^\s\\]*$/.test(n || '') ? n : '/';
const loginPage = (res, next, error, code = 200) => page(res, code, 'Connexion', `<form class="login" method="post" action="/login"><h1>Apps privées</h1>
<input type="hidden" name="next" value="${esc(next)}"><input type="password" name="password" placeholder="Mot de passe" autocomplete="current-password" required autofocus>
${error ? `<p class="err">${esc(error)}</p>` : ''}<button class="btn">Entrer</button><a class="tag" href="/">Retour à la liste</a></form>`);

async function portal(req, res) {
  const ok = authed(req);
  const all = (await apps.list()).filter(a => a.published);
  const cards = all.map(a => `<a class="card" href="/${a.name}/"><b>${a.public ? '' : '🔒 '}${esc(a.title)}</b><p>${esc(a.description)}</p>
<span class="tag">${a.public ? 'publique' : 'privée'}${ok ? ` · ${esc(a.status)} · ${new Date(a.updated).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' })}` : ''}</span></a>`).join('');
  page(res, 200, 'Apps', `<header><h1>Apps</h1>${ok ? '<a class="btn" href="/logout">Quitter</a>' : '<a class="btn" href="/login">Se connecter</a>'}</header>
<div class="grid">${cards || '<p class="tag">Aucune app publiée pour le moment.</p>'}</div>`);
}

const MIME = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'application/javascript; charset=utf-8', mjs: 'application/javascript; charset=utf-8', json: 'application/json', txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8', csv: 'text/csv; charset=utf-8', xml: 'application/xml', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', ico: 'image/x-icon', pdf: 'application/pdf', wasm: 'application/wasm', woff: 'font/woff', woff2: 'font/woff2', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', zip: 'application/zip', webmanifest: 'application/manifest+json' };

// app statique : le code publié ; <nom>/data/… sert le dossier data/public (résultats de scripts)
function serveStatic(req, res, name, s, rest, query) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  let rel; try { rel = decodeURIComponent(rest); } catch (_) { return message(res, 400, 'Adresse invalide'); }
  let root = path.join(apps.vdir(name, s.release), 'code');
  if (rel.startsWith('/data/')) { root = path.join(apps.wdir(name), 'data', 'public'); rel = rel.slice(5); }
  const parts = rel.split('/').filter(Boolean);
  if (parts.some(p => p.startsWith('.') || p.includes('\0')) || parts[0] === 'app.json') return message(res, 404, 'Introuvable');
  let file, st;
  try {
    const base = fs.realpathSync(root);
    file = fs.realpathSync(path.join(base, ...parts));
    if (file !== base && !file.startsWith(base + path.sep)) throw 0;
    st = fs.statSync(file);
    if (st.isDirectory()) {
      if (!rest.endsWith('/')) return redirect(res, `/${name}${rest}/${query}`);
      file = fs.realpathSync(path.join(file, 'index.html'));
      if (!file.startsWith(base + path.sep)) throw 0;
      st = fs.statSync(file);
    }
    if (!st.isFile()) throw 0;
  } catch (_) { return message(res, 404, 'Introuvable'); }
  res.writeHead(200, { 'content-type': MIME[path.extname(file).slice(1).toLowerCase()] || 'application/octet-stream', 'content-length': st.size, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
}

const ips = new Map();
async function ip(name) {
  const c = ips.get(name);
  if (c && Date.now() - c.t < 3000) return c.ip;
  const v = await apps.containerIp(name); ips.set(name, { ip: v, t: Date.now() }); return v;
}
const APP_PORT = 8000;
// le cookie de la passerelle ne sort jamais vers une app ; une app ne peut ni le poser ni élargir ses cookies
function upstreamHeaders(req, name) {
  const h = { ...req.headers };
  if (h.cookie) { h.cookie = h.cookie.split(/;\s*/).filter(c => !c.startsWith('apps_session=')).join('; '); if (!h.cookie) delete h.cookie; }
  delete h.authorization;
  h['x-forwarded-prefix'] = '/' + name; h['x-forwarded-proto'] = 'https';
  return h;
}
function downstreamHeaders(headers, name) {
  const h = { ...headers };
  if (h['set-cookie']) h['set-cookie'] = [].concat(h['set-cookie']).filter(c => !/^\s*apps_session=/i.test(c))
    .map(c => c.replace(/;\s*(domain|path)=[^;]*/gi, '') + `; Path=/${name}/`);
  delete h['service-worker-allowed']; delete h['clear-site-data'];
  if (h.location && h.location.startsWith('/') && !h.location.startsWith('//') && !h.location.startsWith(`/${name}/`)) h.location = '/' + name + h.location;
  return h;
}
async function proxy(req, res, name, target) {
  const host = await ip(name);
  if (!host) return message(res, 502, 'App en erreur');
  const up = http.request({ host, port: APP_PORT, method: req.method, path: target, headers: upstreamHeaders(req, name), timeout: 60000 }, r => {
    res.writeHead(r.statusCode, downstreamHeaders(r.headers, name)); r.pipe(res);
  });
  up.on('timeout', () => up.destroy(new Error('timeout')));
  up.on('error', () => { ips.delete(name); if (!res.headersSent) message(res, 502, 'App injoignable'); else res.destroy(); });
  req.pipe(up);
}

const sameOrigin = req => { const o = req.headers.origin; if (!o) return true; try { return new URL(o).host === req.headers.host; } catch (_) { return false; } };

// → { name, s, m, rest } ou null ; rest commence par « / » (ou est vide)
function route(pathname) {
  const m = /^\/([a-z0-9][a-z0-9-]{1,29})(\/.*)?$/.exec(pathname); if (!m) return null;
  const s = apps.state(m[1]); if (!s || !s.release) return null;
  return { name: m[1], s, m: s.versions[s.release], rest: m[2] || '' };
}

const srv = http.createServer(async (req, res) => {
  try {
    const i = req.url.indexOf('?'), pathname = i < 0 ? req.url : req.url.slice(0, i), query = i < 0 ? '' : req.url.slice(i);
    const who = req.headers['cf-connecting-ip'] || req.socket.remoteAddress;
    if (pathname === '/') return await portal(req, res);
    if (pathname === '/robots.txt') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('User-agent: *\nDisallow: /\n'); }
    if (pathname === '/login') {
      if (req.method !== 'POST') return loginPage(res, safeNext(new URLSearchParams(query).get('next')), '');
      if (!sameOrigin(req)) return message(res, 403, 'Origine refusée');
      let raw = ''; for await (const c of req) { raw += c; if (raw.length > 4000) { res.writeHead(413); return res.end(); } }
      const f = new URLSearchParams(raw), next = safeNext(f.get('next'));
      if (recent(who).length >= 5) return loginPage(res, next, 'Trop d\'essais, réessaie dans 10 minutes.', 429);
      if (!checkPw(f.get('password') || '')) { fails.set(who, [...recent(who), Date.now()]); return loginPage(res, next, 'Mot de passe incorrect.', 401); }
      return redirect(res, next, { 'set-cookie': `apps_session=${mkCookie()}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=604800` });
    }
    if (pathname === '/logout') return redirect(res, '/', { 'set-cookie': 'apps_session=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0' });

    const r = route(pathname);
    if (!r) return message(res, 404, 'App introuvable');
    if (!r.s.public) {
      if (!authed(req)) return req.method === 'GET' ? redirect(res, '/login?next=' + encodeURIComponent(r.rest ? pathname + query : pathname + '/')) : message(res, 401, 'Mot de passe requis');
      if (req.method !== 'GET' && req.method !== 'HEAD' && !sameOrigin(req)) return message(res, 403, 'Origine refusée');
    }
    if (!r.rest) return redirect(res, `/${r.name}/${query}`);
    if (!r.s.enabled) return message(res, 503, 'App arrêtée');
    if (r.m.type === 'static') return serveStatic(req, res, r.name, r.s, r.rest, query);
    return await proxy(req, res, r.name, r.rest + query);
  } catch (e) { console.error(e); if (!res.headersSent) message(res, 500, 'Erreur'); else res.destroy(); }
});

// WebSocket : mêmes règles d'accès, puis tuyau direct vers le conteneur
srv.on('upgrade', async (req, sock, head) => {
  sock.on('error', () => {});
  try {
    const i = req.url.indexOf('?'), pathname = i < 0 ? req.url : req.url.slice(0, i), query = i < 0 ? '' : req.url.slice(i);
    const r = route(pathname);
    if (!r || !r.rest || !r.s.enabled || r.m.type !== 'server' || (!r.s.public && (!authed(req) || !sameOrigin(req)))) return sock.destroy();
    const host = await ip(r.name); if (!host) return sock.destroy();
    const up = net.connect(APP_PORT, host, () => {
      const h = upstreamHeaders(req, r.name);
      up.write(`GET ${r.rest + query} HTTP/1.1\r\n` + Object.entries(h).map(([k, v]) => `${k}: ${v}`).join('\r\n') + '\r\n\r\n');
      if (head.length) up.write(head);
      sock.pipe(up); up.pipe(sock);
    });
    up.on('error', () => sock.destroy()); sock.on('close', () => up.destroy());
  } catch (_) { sock.destroy(); }
});

// ── tâches planifiées, sauvegardes, taille ─────────────────────────
const running = new Set();
const paris = () => { const d = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Paris' }); return { day: d.slice(0, 10), hm: d.slice(11, 16) }; };
function tick() {
  const { day, hm } = paris();
  for (const n of apps.names()) {
    const s = apps.state(n); if (!s.enabled || !s.release) continue;
    const f = path.join(apps.sdir(n), 'schedule.json');
    let last = {}; try { last = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}
    for (const t of s.versions[s.release].tasks || []) {
      const key = n + '/' + t.name; if (running.has(key)) continue;
      const due = t.daily ? hm >= t.daily && last[t.name]?.day !== day : Date.now() - (last[t.name]?.at || 0) >= t.every_minutes * 60e3;
      if (!due) continue;
      last[t.name] = { day, at: Date.now() }; fs.writeFileSync(f, JSON.stringify(last));
      running.add(key);
      apps.runJob(n, t.command, 'tache-' + t.name).catch(e => console.error(key, e.message)).finally(() => running.delete(key));
    }
  }
}
function maintenance() {
  const { day } = paris();
  for (const n of apps.names()) {
    const s = apps.state(n);
    if (s.enabled && apps.size(apps.wdir(n)) > apps.APP_MAX) { console.error(n, 'au-delà de la limite de taille : arrêtée'); apps.action(n, 'stop').catch(() => {}); }
    const out = path.join(apps.BACKUPS, `${n}.${day}.tar.gz`);
    if (!fs.existsSync(out) && apps.size(apps.wdir(n)) <= 2 * apps.APP_MAX) execFile('tar', ['-czf', out + '.tmp', '-C', apps.WORK, n], { timeout: 600000 }, e => { if (!e) fs.renameSync(out + '.tmp', out); else fs.rmSync(out + '.tmp', { force: true }); });
  }
  const shared = path.join(apps.ROOT, 'data', 'shared'), sout = path.join(apps.BACKUPS, `_shared.${day}.tar.gz`); // sauvegarde de /shared
  if (fs.existsSync(shared) && !fs.existsSync(sout) && apps.size(shared) <= 5e9) execFile('tar', ['-czf', sout + '.tmp', '-C', shared, '.'], { timeout: 600000 }, e => { if (!e) fs.renameSync(sout + '.tmp', sout); else fs.rmSync(sout + '.tmp', { force: true }); });
  for (const f of fs.readdirSync(apps.BACKUPS)) { const p = path.join(apps.BACKUPS, f); if (Date.now() - fs.statSync(p).mtimeMs > 7 * 864e5) fs.rmSync(p, { force: true }); }
}

srv.listen(PORT, '127.0.0.1', () => {
  console.log('apps sur 127.0.0.1:' + PORT);
  setInterval(() => { try { tick(); } catch (e) { console.error(e); } }, 60e3);
  setInterval(() => { try { maintenance(); } catch (e) { console.error(e); } }, 3600e3);
  setTimeout(() => { try { maintenance(); } catch (e) { console.error(e); } }, 30e3);
});
