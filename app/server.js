// Loubard Agent : serveur web. Sert /businessagent/ (derrière un reverse proxy HTTPS).
// Les clés (RunPod, llama) restent côté serveur ; le navigateur n'a qu'un cookie de session signé.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const store = require('./store'), agent = require('./agent'), tools = require('./tools'), sandbox = require('./sandbox'), { cleaned } = require('./clean'), apps = require('./apps'), vms = require('./vms'), root = require('./rootclient'), skills = require('./skills'), search = require('./search'), journal = require('./journal'), memory = require('./memory'), projects = require('./projects'), muse = require('./muse'), servermap = require('./servermap'), musetasks = require('./musetasks'), vault = require('./vault');
servermap.start();
require('./selfupdate').start();
skills.seed();

const ROOT = process.env.UNLIMITED_ROOT || path.resolve(__dirname, '..');
const BASE = '/businessagent';
// adresse publique de l'application (liens affichés pour les agents externes)
const PUBLIC_URL = (process.env.PUBLIC_URL || 'http://127.0.0.1:' + (process.env.PORT || 3050)).replace(/\/$/, '');
const PORT = +(process.env.PORT || 3050);
// scripts, profils et .env du pod GPU : dossier pod/
const POD = process.env.POD_ROOT || path.join(ROOT, 'pod');
// .env du projet (même parseur simple que deploy/_lib.sh : KEY=VALUE, # commentaires)
function loadEnv(f) {
  const o = {};
  try { for (let l of fs.readFileSync(f, 'utf8').split('\n')) {
    l = l.replace(/(^|\s)#.*/, '').trim(); const i = l.indexOf('='); if (i < 1) continue;
    let v = l.slice(i + 1).trim().replace(/^(["'])(.*)\1$/, '$2'); o[l.slice(0, i).trim()] = v; } } catch (_) {}
  return o;
}
const ENV = { ...loadEnv(path.join(POD, '.env')), ...loadEnv(path.join(ROOT, 'app', '.web.env')), ...process.env };
const SECRET = Buffer.from(ENV.SESSION_SECRET || '', 'hex');
if (SECRET.length < 16 || !ENV.APP_PASSWORD_HASH) { console.error('SESSION_SECRET / APP_PASSWORD_HASH manquants'); process.exit(1); }
const PROF = (() => { try { return JSON.parse(fs.readFileSync(path.join(POD, 'profiles.json'), 'utf8')); } catch (_) { return { default: '', profiles: [] }; } })();
const profEnv = id => { const f = PROF.profiles.find(x => x.id === id); return f ? { QUANT: f.quant, CTX: String(f.ctx), VISION: String(f.vision), CONTAINER_DISK_GB: String(f.disk), GPU_TYPE_IDS: f.gpus.join(','),
  // 2 requêtes à la fois sur nos pods, pour que /btw réponde pendant une génération (ajouté en dernier par start.sh, contexte partagé)
  ...(ENV.BA_SLOTS === '1' ? {} : { EXTRA_ENV_JSON: JSON.stringify({ EXTRA_ARGS: '--parallel 2 --kv-unified' }) }) } : null; };
const API = ENV.RUNPOD_API_BASE || 'https://api.runpod.io/v2';

const rd = f => { try { return fs.readFileSync(path.join(POD, f), 'utf8').trim(); } catch (_) { return ''; } };
const sign = s => crypto.createHmac('sha256', SECRET).update(s).digest('base64url');
const mkCookie = (age = 12 * 3600) => { const e = Date.now() + age * 1000; return `${e}.${sign(String(e))}`; };
function authed(req) {
  const m = /(?:^|; )ba_session=([^;]+)/.exec(req.headers.cookie || ''); if (!m) return false;
  const [e, s] = m[1].split('.'); if (!e || !s || +e < Date.now()) return false;
  const a = Buffer.from(sign(e)), b = Buffer.from(s); return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function checkPw(pw) { // hash = scrypt$salt$hex
  const [, salt, hex] = ENV.APP_PASSWORD_HASH.split('$');
  const h = crypto.scryptSync(pw, salt, 32); const t = Buffer.from(hex, 'hex');
  return h.length === t.length && crypto.timingSafeEqual(h, t);
}
// anti force brute : 5 essais / 10 min / IP
const fails = new Map();
function throttled(ip) { const a = (fails.get(ip) || []).filter(t => Date.now() - t < 600e3); fails.set(ip, a); return a.length >= 5; }

const body = req => new Promise((ok, ko) => { let b = ''; req.on('data', c => { b += c; if (b.length > 2e7) { ko(new Error('trop gros')); req.destroy(); } }); req.on('end', () => ok(b)); });
const json = (res, code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
const sh = (cmd, args, ms = 120000) => new Promise(r => execFile(cmd, args, { cwd: POD, timeout: ms, env: { ...process.env, ...ENV } }, (e, so, se) => r({ code: e ? (e.code || 1) : 0, out: so + se })));
const shHas = (cmd, args, ms, extra) => new Promise(r => execFile(cmd, args, { cwd: POD, timeout: ms, env: { ...process.env, ...ENV, ...(extra || {}) } }, (e, so, se) => r({ code: e ? (e.code || 1) : 0, out: so + se })));

const curCtx = () => (PROF.profiles.find(x => x.id === rd('.pod_profile')) || {}).ctx;
const llmKey = () => ENV.LLAMA_API_KEY;
const podId = () => rd('.pod_id'), podUrl = () => rd('.pod_url');
const claudeToken = () => ENV.CLAUDE_CODE_OAUTH_TOKEN || '';
async function rp(method, p, b) {
  const r = await fetch(API + p, { method, headers: { authorization: 'Bearer ' + ENV.RUNPOD_API_KEY, 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch (_) { j = { raw: t }; } return { status: r.status, j };
}

async function status() {
  const id = podId(); if (!id) return { state: 'none' };
  const r = await rp('GET', '/pods/' + id);
  if (r.status === 404) return { state: 'none' };
  if (r.status !== 200) return { state: 'error', detail: r.j.detail || r.status };
  const p = r.j; let health = false;
  if (p.status === 'RUNNING' && podUrl()) { try { health = (await fetch(podUrl() + '/health', { signal: AbortSignal.timeout(4000) })).ok; } catch (_) {} }
  return { state: p.status, profile: rd('.pod_profile'), id, cost: p.cost, gpu: p.gpu && (p.gpu.id || p.gpu.displayName || p.gpu), health };
}

let busy = false; // une seule opération start/stop à la fois
let deployProc = null;
const srv = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x'); let p = u.pathname;
    if (!p.startsWith(BASE)) { res.writeHead(404); return res.end(); }
    p = p.slice(BASE.length) || '/';
    res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('referrer-policy', 'no-referrer'); res.setHeader('cache-control', 'no-store');
    const ip = req.headers['cf-connecting-ip'] || req.socket.remoteAddress;

    if (p.startsWith('/static/')) { const f = path.join(__dirname, 'static', path.basename(p)); if (fs.existsSync(f)) { res.writeHead(200, { 'content-type': f.endsWith('.css') ? 'text/css' : 'application/javascript', 'cache-control': 'no-cache' }); return res.end(fs.readFileSync(f)); } }
    if (p === '/' && req.method === 'GET') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'" }); // adresses versionnées : Cloudflare fait garder les .js 4 h au navigateur
      return res.end(fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8').replace(/\/static\/([\w.-]+)"/g, (m, f) => { try { return `/static/${f}?v=${Math.floor(fs.statSync(path.join(__dirname, 'static', f)).mtimeMs)}"`; } catch (_) { return m; } })); }

    if (p === '/dav' || p.startsWith('/dav/')) return await require('./dav').handle(req, res, p.slice(4), BASE + '/dav'); // coffre pour l'app Obsidian
    if (p === '/memory') { // mémoire en ligne : une clé par agent, limitée à ses dossiers
      const who = vault.identify(req.headers.authorization);
      if (!who) return json(res, 401, { error: 'auth' });
      if (req.method !== 'POST') { res.writeHead(405); return res.end(); }
      let m; try { m = JSON.parse(await body(req)); } catch (_) { return json(res, 400, { error: 'json' }); }
      const out = Array.isArray(m) ? m.slice(0, 20).map(x => vault.rpc(who, x)).filter(Boolean) : vault.rpc(who, m);
      if (!out || (Array.isArray(out) && !out.length)) { res.writeHead(202); return res.end(); }
      return json(res, 200, out);
    }
    if (p === '/mcp') { // Muse : clé propre, lecture seule
      if (!muse.allowed(req.headers.authorization)) return json(res, 401, { error: 'auth' });
      if (req.method !== 'POST') { res.writeHead(405); return res.end(); }
      let m; try { m = JSON.parse(await body(req)); } catch (_) { return json(res, 400, { error: 'json' }); }
      muse.touch(req.headers['user-agent'], m?.params?.name || m?.method);
      const out = Array.isArray(m) ? m.map(muse.rpc).filter(Boolean) : muse.rpc(m);
      if (!out || (Array.isArray(out) && !out.length)) { res.writeHead(202); return res.end(); }
      return json(res, 200, out);
    }
    if (p === '/api/login' && req.method === 'POST') {
      if (throttled(ip)) return json(res, 429, { error: 'Trop d\'essais, réessaie dans 10 min.' });
      let pw = ''; try { pw = JSON.parse(await body(req)).password || ''; } catch (_) {}
      if (!pw || !checkPw(pw)) { fails.get(ip).push(Date.now()); return json(res, 401, { error: 'Mot de passe incorrect.' }); }
      const age = /BusinessAgentApp/.test(req.headers['user-agent'] || '') ? 365 * 86400 : 12 * 3600; // l'app iPhone reste connectée
      res.setHeader('set-cookie', `ba_session=${mkCookie(age)}; Path=${BASE}; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`);
      return json(res, 200, { ok: true });
    }
    if (p === '/api/logout') { res.setHeader('set-cookie', `ba_session=; Path=${BASE}; HttpOnly; Secure; SameSite=Strict; Max-Age=0`); return json(res, 200, { ok: true }); }
    if (!authed(req)) return json(res, 401, { error: 'auth' });

    // CSRF : toute écriture doit venir de notre origine
    if (req.method !== 'GET') { const o = req.headers.origin || ''; if (o) { let h = ''; try { h = new URL(o).host; } catch (_) {} if (h !== (req.headers.host || '')) return json(res, 403, { error: 'origine refusée' }); } }

    if (p === '/api/status') return json(res, 200, await status());

    if (p === '/api/profiles') return json(res, 200, { default: PROF.default, profiles: PROF.profiles, current: rd('.pod_profile') });
    if (p === '/api/available') {
      const pr = PROF.profiles.find(x => x.id === (u.searchParams.get('profile') || PROF.default)); if (!pr) return json(res, 400, { error: 'profil inconnu' });
      try { return json(res, 200, { profile: pr.id, ...(await require('./gpus').listAvailable(rp, { need: pr.vram || 0, exclude: /B200|B300/, cloud: ENV.CLOUD_TYPE || 'SECURE', mincuda: ENV.MIN_CUDA_VERSION || '12.8' })) }); }
      catch (e) { return json(res, 502, { error: String(e.message || e) }); }
    }
    if (p === '/api/pod/start' && req.method === 'POST') {
      let b = {}; try { b = JSON.parse(await body(req)); } catch (_) {}
      if (b.confirm !== 'OUI') return json(res, 400, { error: 'Confirmation « OUI » requise (le GPU est facturé à la seconde).' });
      const pid = b.profile || PROF.default; const pe = profEnv(pid); if (!pe) return json(res, 400, { error: 'Profil inconnu : ' + pid });
      if (b.gpu) { if (!/^[\w .()\/-]{3,80}$/.test(String(b.gpu))) return json(res, 400, { error: 'GPU invalide' }); pe.GPU_TYPE_IDS = String(b.gpu); }
      else { try { const L = await require('./gpus').listAvailable(rp, { need: (PROF.profiles.find(x => x.id === pid) || {}).vram || 0, exclude: /B200|B300/, cloud: ENV.CLOUD_TYPE || 'SECURE', mincuda: ENV.MIN_CUDA_VERSION || '12.8' }); if (L.auto.length) pe.GPU_TYPE_IDS = L.auto.join(','); } catch (_) { /* repli : liste statique du profil */ } }
      if (busy) return json(res, 409, { error: 'Opération en cours.' });
      const s = await status(); if (['PROVISIONING', 'STARTING', 'RUNNING'].includes(s.state)) return json(res, 409, { error: 'Un pod existe déjà.' });
      const lf = fs.openSync(path.join(ROOT, 'app', 'deploy.log'), 'w'); // erreurs comprises : « aucun GPU disponible » doit se voir
      busy = true; const c = deployProc = spawn('bash', ['deploy/deploy_pod.sh'], { cwd: POD, env: { ...process.env, ...ENV, ...pe }, detached: true, stdio: ['ignore', lf, lf] }); fs.closeSync(lf);
      fs.writeFileSync(path.join(POD, '.pod_profile'), pid); c.on('exit', () => { busy = false; if (deployProc === c) deployProc = null; }); c.unref();
      return json(res, 202, { started: true });
    }
    if (p === '/api/pod/stop' && req.method === 'POST') { if (deployProc) { try { process.kill(-deployProc.pid, 'SIGTERM'); } catch (_) {} busy = false; } const r = await sh('bash', ['deploy/stop_pod.sh', ENV.IDLE_ACTION === 'stop' ? 'stop' : 'remove'], 60000); return json(res, 200, { text: r.out }); }
    if (p === '/api/pod/log') { let t = ''; try { t = fs.readFileSync(path.join(ROOT, 'app', 'deploy.log'), 'utf8').slice(-6000); } catch (_) {} return json(res, 200, { text: t, busy }); }

    // ---------- bibliothèque : tous les documents de toutes les conversations + recherche ----------
    if (p === '/api/documents' && req.method === 'GET') return json(res, 200, search.files(u.searchParams.get('q') || ''));
    if (p === '/api/search' && req.method === 'GET') { const q = (u.searchParams.get('q') || '').trim(); return json(res, 200, q.length < 2 ? [] : search.chats(q)); }
    // ---------- apps et VM (actions réservées à l'utilisateur) ----------
    if (p === '/api/apps' && req.method === 'GET') {
      let v = [], vmError = ''; try { v = await vms.list(); } catch (e) { vmError = e.message; }
      return json(res, 200, { apps: await apps.list(), vms: v, vmError });
    }
    const mA = /^\/api\/(apps|vms)\/([a-z0-9-]{1,30})\/([a-z-]+)$/.exec(p);
    if (mA && req.method === 'POST') {
      try { await (mA[1] === 'apps' ? apps : vms).action(mA[2], mA[3]); return json(res, 200, { ok: true }); }
      catch (e) { return json(res, 400, { error: e.message }); }
    }
    if (p === '/api/links' && req.method === 'GET') { // annuaire de liens facultatif (JSON)
      try { return json(res, 200, JSON.parse(fs.readFileSync(ENV.LINKS_FILE || path.join(ROOT, 'data', 'links.json'), 'utf8'))); } catch (_) { return json(res, 200, []); }
    }
    if (p === '/api/muse/unread' && req.method === 'GET') { const d = musetasks.lastDelivered(); return json(res, 200, { unread: musetasks.unread(), conv: d?.conv || null, ts: d?.delivered || 0 }); }
    if (p === '/api/muse/read' && req.method === 'POST') { musetasks.markRead(); return json(res, 200, { ok: true }); }
    if (p === '/api/muse' && req.method === 'GET') return json(res, 200, { url: PUBLIC_URL + BASE + '/mcp', key: muse.key(), tasks: musetasks.all().slice(-20).reverse(), seen: muse.seen(), instructions: fs.readFileSync(path.join(__dirname, 'muse-instructions.md'), 'utf8') });
    // ---------- mémoire en ligne (coffre) ----------
    if (p === '/api/vault/obsidian' && req.method === 'GET') return json(res, 200, { uri: require('./dav').setupUri('https://' + req.headers.host + BASE + '/dav') });
    if (p === '/api/vault' || p.startsWith('/api/vault/')) {
      const q = u.searchParams;
      try {
        if (p === '/api/vault' && req.method === 'GET') return json(res, 200, vault.list(vault.OWNER, q.get('folder') || ''));
        if (p === '/api/vault/search') return json(res, 200, vault.search(vault.OWNER, q.get('q') || ''));
        if (p === '/api/vault/file' && req.method === 'GET') return json(res, 200, vault.read(vault.OWNER, q.get('path'), q.get('offset')));
        if (p === '/api/vault/file' && req.method === 'POST') { const b = JSON.parse(await body(req)); return json(res, 200, { path: vault.write(vault.OWNER, b.path, b.text) }); }
        if (p === '/api/vault/keys' && req.method === 'GET') return json(res, 200, { keys: vault.keys(), folders: [...vault.list(vault.OWNER, '').dirs.map(d => d.path), ...vault.list(vault.OWNER, '').files], log: vault.recent(40), url: PUBLIC_URL + BASE + '/memory' });
        if (p === '/api/vault/keys' && req.method === 'POST') { const b = JSON.parse(await body(req)); return json(res, 200, vault.createKey(b.name)); }
        const mK = /^\/api\/vault\/keys\/([a-z0-9]+)(\/revoke)?$/.exec(p);
        if (mK && req.method === 'POST') { if (mK[2]) vault.revoke(mK[1]); else vault.setPerms(mK[1], JSON.parse(await body(req))); return json(res, 200, { ok: true }); }
      } catch (e) { return json(res, 400, { error: e.message }); }
      return json(res, 404, { error: 'inconnu' });
    }
    // ---------- projets ----------
    if (p === '/api/projects' && req.method === 'GET') return json(res, 200, projects.list());
    if (p === '/api/projects' && req.method === 'POST') { try { projects.create(String(JSON.parse(await body(req)).name || '')); return json(res, 200, { ok: true }); } catch (e) { return json(res, 400, { error: e.message }); } }
    const mP = /^\/api\/projects\/([A-Za-z0-9_-]+)(\/file)?$/.exec(p);
    if (mP) {
      const n = mP[1]; if (!projects.exists(n)) return json(res, 404, { error: 'projet inconnu' });
      const root = fs.realpathSync(path.join(projects.DIR, n));
      if (mP[2]) { // téléchargement, mêmes protections que les fichiers d'une conversation
        let abs; try { abs = tools.safe(null, '/projects/' + n + '/' + (u.searchParams.get('path') || '')); if (!fs.statSync(abs).isFile()) throw 0; } catch (_) { return json(res, 404, { error: 'fichier introuvable' }); }
        let safe; try { safe = await cleaned(abs); } catch (e) { return json(res, 422, { error: 'Téléchargement bloqué : métadonnées non supprimables.' }); }
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': fs.statSync(safe).size, 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(abs))}`, 'content-security-policy': "sandbox; default-src 'none'" });
        return fs.createReadStream(safe).pipe(res);
      }
      if (req.method === 'POST') { try { projects.setInstructions(n, JSON.parse(await body(req)).instructions || ''); return json(res, 200, { ok: true }); } catch (e) { return json(res, 400, { error: e.message }); } }
      return json(res, 200, { instructions: projects.instructions(n), files: tools.walk(root, root).sort((a, b) => b.mtime - a.mtime).slice(0, 300), chats: store.list().filter(c => c.project === n).map(c => ({ id: c.id, title: c.title, updated: c.updated })) });
    }
    // ---------- mémoire commune ----------
    if (p === '/api/memory') {
      if (req.method === 'GET') return json(res, 200, { text: memory.read() });
      if (req.method === 'POST') { try { memory.write(JSON.parse(await body(req)).text || ''); return json(res, 200, { ok: true }); } catch (e) { return json(res, 400, { error: e.message }); } }
    }
    // ---------- journal ----------
    if (p === '/api/journal' && req.method === 'GET') return json(res, 200, { today: journal.today(), days: journal.list() });
    const mJ = /^\/api\/journal\/(\d{4}-\d{2}-\d{2})(\/generate)?$/.exec(p);
    if (mJ) {
      try {
        if (req.method === 'POST' && mJ[2]) return json(res, 200, { text: await journal.generate(mJ[1], await journalOpts()) });
        if (req.method === 'POST') { journal.write(mJ[1], JSON.parse(await body(req)).text || ''); return json(res, 200, { ok: true }); }
        return json(res, 200, { text: journal.read(mJ[1]) });
      } catch (e) { return json(res, 400, { error: e.message }); }
    }
    // ---------- bibliothèque de skills ----------
    if (p === '/api/skills' && req.method === 'GET') return json(res, 200, skills.list());
    const mS = /^\/api\/skills\/([a-z0-9-]+)$/.exec(p);
    if (mS) {
      try {
        if (req.method === 'GET') return json(res, 200, skills.read(mS[1]));
        if (req.method === 'DELETE') { skills.remove(mS[1]); return json(res, 200, { ok: true }); }
        if (req.method === 'POST') { const b = JSON.parse(await body(req)); skills.save(mS[1], b.description, b.body); return json(res, 200, { ok: true }); }
      } catch (e) { return json(res, 400, { error: e.message }); }
    }
    // ---------- conversations ----------
    const mC = /^\/api\/convs\/([a-f0-9]{16})(\/[a-z]+)?$/.exec(p);
    if (p === '/api/convs' && req.method === 'GET') return json(res, 200, store.list().map(c => ({ ...c, active: !!agent.getRun(c.id)?.active })));
    if (p === '/api/convs' && req.method === 'POST') return json(res, 200, store.create());
    if (mC) {
      const id = mC[1], sub = mC[2] || '';
      if (!store.exists(id)) return json(res, 404, { error: 'conversation inconnue' });
      if (sub === '' && req.method === 'GET') return json(res, 200, { meta: store.meta(id), messages: store.messages(id).filter(m => !m.hidden), queue: store.meta(id).queue || [], waiting: agent.waitingLater(id), active: !!agent.getRun(id)?.active, since: agent.getRun(id)?.active ? agent.getRun(id).since : 0, events: (agent.getRun(id)?.events.length) || 0 });
      if (sub === '' && req.method === 'DELETE') { agent.stop(id); await root.set(id, false); await sandbox.stop(id); store.remove(id); require('./history').forget(id); return json(res, 200, { ok: true }); }
      if (sub === '' && req.method === 'PATCH') { const b = JSON.parse(await body(req)); const m = store.meta(id); if (typeof b.title === 'string') m.title = b.title.slice(0, 120); if (typeof b.thinking === 'boolean') m.thinking = b.thinking; if (typeof b.project === 'string' && (b.project === '' || projects.exists(b.project)) && b.project !== (m.project || '')) { m.project = b.project; delete m.claude_session; delete m.claude_ts; delete m.cc_session; }
        if (typeof b.long === 'boolean') { m.long = b.long; if (!b.long) delete m.longState; } if (['cc', 'own', 'claude'].includes(b.engine)) m.engine = b.engine; store.saveMeta(id, m); return json(res, 200, m); }
      if (sub === '/send' && req.method === 'POST') {
        const b = JSON.parse(await body(req)); const text = String(b.text || '').trim(); const att = (Array.isArray(b.attachments) ? b.attachments : []).map(String).slice(0, 10);
        if (!text && !att.length) return json(res, 400, { error: 'message vide' });
        if (agent.getRun(id)?.active) { // réponse en cours : le message attend son tour
          try { for (const a of att) tools.safe(id, a); } catch (e) { return json(res, 400, { error: e.message }); }
          return json(res, 202, { queued: agent.enqueue(id, text, att) });
        }
        if (store.meta(id).engine === 'claude') { if (!ENV.CLAUDE_CODE_OAUTH_TOKEN) return json(res, 409, { error: 'Claude n\'est pas encore connecté sur le serveur.' }); }
        else if (!podUrl()) return json(res, 409, { error: 'Aucun pod actif. Démarre le serveur GPU (barre latérale) ou passe sur Claude.' });
        try { for (const a of att) tools.safe(id, a); } catch (e) { return json(res, 400, { error: e.message }); }
        const waiting = agent.takeQueue(id); // restés en attente après une erreur
        agent.start(id, [waiting.text, text].filter(Boolean).join('\n\n'), [...waiting.attachments, ...att], { podUrl, key: llmKey(), claudeToken, ctx: curCtx }); return json(res, 202, { started: true });
      }
      const agentOpts = () => ({ podUrl, key: llmKey(), ctx: curCtx });
      if (sub === '/compact' && req.method === 'POST') {
        if (store.meta(id).engine === 'claude') return json(res, 409, { error: 'Claude compresse son contexte tout seul.' });
        if (!podUrl()) return json(res, 409, { error: 'Aucun pod actif. Démarre le serveur GPU (barre latérale).' });
        try { return json(res, 200, { compacted: await agent.compactNow(id, agentOpts()) }); } catch (e) { return json(res, 409, { error: e.message }); }
      }
      if (sub === '/btw' && req.method === 'POST') {
        const b = JSON.parse(await body(req)); const text = String(b.text || '').trim().slice(0, 8000);
        if (!text) return json(res, 400, { error: 'question vide' });
        const engine = ['cc', 'own', 'claude'].includes(b.engine) ? b.engine : store.meta(id).engine; // le choix affiché, pas celui du dernier envoi
        if (engine !== 'claude' && !podUrl()) return json(res, 409, { error: 'Aucun pod actif. Démarre le serveur GPU (barre latérale) ou passe sur Claude.' });
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
        const ac = new AbortController(); res.on('close', () => ac.abort());
        try { await agent.btw(id, text, { ...agentOpts(), engine, claudeToken: claudeToken() }, t => res.write(t), ac.signal); } catch (e) { if (!ac.signal.aborted) res.write('\n⚠ ' + e.message); }
        return res.end();
      }
      if (sub === '/stop' && req.method === 'POST') { const q = agent.takeQueue(id); return json(res, 200, { stopped: agent.stop(id), queued: q }); }
      if (sub === '/root' && req.method === 'GET') return json(res, 200, { on: await root.isOn(id) });
      if (sub === '/root' && req.method === 'POST') {
        if (!/^application\/json/.test(req.headers['content-type'] || '')) return json(res, 415, { error: 'json requis' });
        const on = JSON.parse(await body(req)).on === true;
        const r = await root.set(id, on);
        if (r.status !== 200) return json(res, r.status, { error: r.error });
        if (on) agent.rootOn(id); return json(res, 200, { on: r.on });
      }
      if (sub === '/approve' && req.method === 'POST') {
        if (!/^application\/json/.test(req.headers['content-type'] || '')) return json(res, 415, { error: 'json requis' });
        const b = JSON.parse(await body(req)); return agent.approve(id, String(b.token || ''), b.ok === true) ? json(res, 200, { ok: true }) : json(res, 404, { error: 'demande expirée' });
      }
      if (sub === '/stream') {
        const from = +u.searchParams.get('from') || 0;
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
        const send = ev => res.write('data: ' + JSON.stringify(ev) + '\n\n');
        const off = agent.subscribe(id, from, ev => { send(ev); if (['done', 'error', 'stopped'].includes(ev.type)) { res.end(); } });
        if (!off) { send({ type: 'idle' }); return res.end(); }
        const r = agent.getRun(id); if (!r.active && r.events.length <= from) { send({ type: 'idle' }); off(); return res.end(); }
        const hb = setInterval(() => res.write(': hb\n\n'), 15000); req.on('close', () => { clearInterval(hb); off(); }); return;
      }
      if (sub === '/files') { const root = fs.realpathSync(store.ws(id)); return json(res, 200, tools.walk(root, root).sort((a, b) => b.mtime - a.mtime)); }
      if (sub === '/file') {
        let abs; try { abs = tools.safe(id, u.searchParams.get('path')); if (!fs.statSync(abs).isFile()) throw 0; } catch (_) { return json(res, 404, { error: 'fichier introuvable' }); }
        const ext = path.extname(abs).slice(1).toLowerCase(); const inline = u.searchParams.get('inline') === '1' && ['pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'txt', 'md'].includes(ext);
        const MT = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8', json: 'application/json', csv: 'text/csv; charset=utf-8', zip: 'application/zip' };
        let safe; try { safe = await cleaned(abs); } catch (e) { return json(res, 422, { error: 'Téléchargement bloqué : métadonnées non supprimables. ' + e.message }); }
        res.writeHead(200, { 'content-type': (inline && MT[ext]) || MT[ext] || 'application/octet-stream', 'content-length': fs.statSync(safe).size, 'content-disposition': (inline ? 'inline' : 'attachment') + `; filename*=UTF-8''${encodeURIComponent(path.basename(abs))}`, 'content-security-policy': "sandbox; default-src 'none'" });
        return fs.createReadStream(safe).pipe(res);
      }
      if (sub === '/zip') {
        const tmp = path.join(require('os').tmpdir(), 'ba-' + id + '-' + Date.now() + '.zip');
        const root = fs.realpathSync(store.ws(id));
        const py = "import zipfile,os,sys\nroot,out=sys.argv[1],sys.argv[2]\nz=zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED)\nfor d,ds,fs_ in os.walk(root):\n  ds[:]=[x for x in ds if x not in ('.home','.claude-home','.cache','node_modules','.git')]\n  for f in fs_:\n    p=os.path.join(d,f)\n    if os.path.isfile(p) and not os.path.islink(p): z.write(p,os.path.relpath(p,root))\nz.close()";
        const r = await sh('python3', ['-c', py, root, tmp], 120000); if (r.code) return json(res, 500, { error: 'zip impossible' });
        let safe; try { safe = await cleaned(tmp, 'archive.zip'); } catch (e) { return json(res, 422, { error: 'Téléchargement bloqué : métadonnées non supprimables. ' + e.message }); } finally { fs.unlink(tmp, () => {}); }
        res.writeHead(200, { 'content-type': 'application/zip', 'content-length': fs.statSync(safe).size, 'content-disposition': `attachment; filename="businessagent-${id}.zip"` });
        const rs = fs.createReadStream(safe); rs.pipe(res); return;
      }
      if (sub === '/upload' && req.method === 'POST') {
        const nm = path.basename(String(u.searchParams.get('name') || 'fichier')).replace(/[^\w.\- ()éèàùçÉ]/g, '_').slice(0, 120) || 'fichier';
        let dest; try { dest = tools.safe(id, 'uploads/' + nm); } catch (e) { return json(res, 400, { error: e.message }); }
        let n = 0; const ws_ = fs.createWriteStream(dest, { mode: 0o666, flags: fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | fs.constants.O_NOFOLLOW });
        ws_.on('error', () => {});
        let tooBig = false; req.on('data', c => { n += c.length; if (n > 100e6 && !tooBig) { tooBig = true; req.destroy(); ws_.destroy(); fs.unlink(dest, () => {}); } });
        req.pipe(ws_); await new Promise(r => ws_.on('close', r)); if (tooBig) return;
        return json(res, 200, { path: 'uploads/' + nm, size: n });
      }
    }
    // ---------- fichiers statiques ----------
    if (p.startsWith('/static/')) { const f = path.join(__dirname, 'static', path.basename(p)); if (fs.existsSync(f)) { res.writeHead(200, { 'content-type': f.endsWith('.css') ? 'text/css' : 'application/javascript', 'cache-control': 'no-cache' }); return res.end(fs.readFileSync(f)); } }
    json(res, 404, { error: 'not found' });
  } catch (e) { console.error(e); if (!res.headersSent) json(res, 500, { error: 'erreur serveur' }); else res.end(); }
});
// le pod n'est utilisé que s'il répond déjà
async function journalOpts() { let up = ''; if (podUrl()) { try { if ((await fetch(podUrl() + '/health', { signal: AbortSignal.timeout(4000) })).ok) up = podUrl(); } catch (_) {} } return { token: claudeToken(), podUrl: up, key: llmKey() }; }
{ let o = { token: claudeToken() }; const refresh = () => journalOpts().then(x => { o = x; }).catch(() => {}); refresh(); setInterval(refresh, 4 * 60e3).unref(); journal.schedule(() => o); }
sandbox.cleanupAll().catch(() => {});
// une tâche interrompue par un redémarrage du serveur reprend toute seule
const wasRunning = store.list().filter(c => c.running).map(c => c.id); // à l'instant du démarrage seulement
setTimeout(() => { for (const cid of wasRunning) { const c = { id: cid }; if ((store.meta(cid) || {}).engine === 'claude' ? !claudeToken() : !podUrl()) continue; { try { agent.resume(c.id, { podUrl, claudeToken, key: llmKey(), ctx: curCtx }); console.log('reprise de la conversation', c.id); } catch (e) { console.error('reprise :', e.message); } } } }, 3000);
setTimeout(() => { for (const c of store.list()) agent.rearm(c.id, { podUrl, claudeToken, key: llmKey(), ctx: curCtx }); }, 5000);
require('./musedeliver').start({ agent, root, opts: () => ({ podUrl, claudeToken, key: llmKey(), ctx: curCtx }), canRun: m => m.engine === 'claude' ? !!claudeToken() : !!podUrl() });
srv.listen(PORT, '127.0.0.1', () => console.log('businessagent-web sur 127.0.0.1:' + PORT));
