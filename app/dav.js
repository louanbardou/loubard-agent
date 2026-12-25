// WebDAV du coffre, pour l'app Obsidian (plugin Remotely Save) sur iPhone et ailleurs.
// Les fichiers restent ~/vault (la référence) ; chaque écriture est gardée dans git. Identifiants propres à ce seul accès.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { execFileSync } = require('child_process');
const vault = require('./vault');
const DATA = process.env.VAULT_DATA || path.join(process.env.DATA_DIR || path.resolve(__dirname, '..', 'data'));
const CRED = path.join(DATA, 'dav.json');
const BASEDIR = 'coffre', USER = 'obsidian', MAX = 20e6;
const BADNAME = /^(\.env.*|.*\.(pem|key|p12|keychain)|id_(rsa|ed25519).*|credentials.*)$/i;
const TEXT = /\.(md|txt|csv|json|canvas|py|mjs|js|sh|yml|yaml)$/i;

function cred() {
  try { return JSON.parse(fs.readFileSync(CRED, 'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') throw e; const c = { user: USER, password: crypto.randomBytes(24).toString('base64url') };
    fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(CRED, JSON.stringify(c), { mode: 0o600, flag: 'wx' }); return c; }
}
const h = s => crypto.createHash('sha256').update(s).digest();
function allowed(header) {
  const m = /^Basic\s+(\S+)$/i.exec(String(header || '')); if (!m) return false;
  const c = cred(); return crypto.timingSafeEqual(h(Buffer.from(m[1], 'base64').toString('utf8')), h(`${c.user}:${c.password}`));
}
// lien à ouvrir sur l'iPhone : règle d'un coup le plugin Remotely Save (le coffre Obsidian doit s'appeler vaultName)
function setupUri(url, vaultName = 'Coffre') {
  const c = cred();
  const data = { serviceType: 'webdav', webdav: { address: url, username: c.user, password: c.password, authType: 'basic', depth: 'manual_1', remoteBaseDir: BASEDIR, customHeaders: '' },
    autoRunEveryMilliseconds: 300000, initRunAfterMilliseconds: 10000, syncOnSaveAfterMilliseconds: 10000, conflictAction: 'keep_newer', protectModifyPercentage: 50, agreeToUseSyncV3: true };
  return `obsidian://remotely-save?func=settings&version=0.5.25&vault=${encodeURIComponent(vaultName)}&data=${encodeURIComponent(JSON.stringify(data))}`;
}

// chemin demandé -> chemin relatif au coffre ('' = le coffre, null = racine du partage) ; refuse fichiers cachés, traversée, liens
function resolve(raw) {
  const parts = raw.split('/').filter(Boolean).map(decodeURIComponent);
  if (!parts.length) return { rel: null };
  if (parts.shift() !== BASEDIR) return null;
  if (parts.some(s => s.startsWith('.') || s.includes('/') || s.includes('\\') || s.includes('\0'))) return null;
  let p = vault.DIR;
  for (const s of parts) { p = path.join(p, s); let st; try { st = fs.lstatSync(p); } catch (_) { continue; } if (st.isSymbolicLink()) return null; }
  return { rel: parts.join('/'), abs: p };
}
function git(rel, msg) {
  try { const g = a => execFileSync('git', ['-C', vault.DIR, '-c', 'user.name=vault', '-c', 'user.email=vault@localhost', ...a], { stdio: 'ignore', timeout: 20000 });
    g(['add', '-A', '--', rel]); g(['commit', '-q', '-m', msg, '--', rel]); } catch (_) {} // rien à valider, ou Voice/ (ignoré)
}
const xml = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function entry(href, st) {
  const dir = st.isDirectory();
  return `<d:response><d:href>${xml(href)}</d:href><d:propstat><d:prop><d:resourcetype>${dir ? '<d:collection/>' : ''}</d:resourcetype>` +
    `${dir ? '' : `<d:getcontentlength>${st.size}</d:getcontentlength>`}<d:getlastmodified>${st.mtime.toUTCString()}</d:getlastmodified></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
}
const enc = rel => rel.split('/').map(encodeURIComponent).join('/');

async function handle(req, res, sub, prefix) { // sub : chemin après /dav ; prefix : chemin public du partage
  const end = (code, headers = {}, body) => { res.writeHead(code, { 'cache-control': 'private, no-store', ...headers }); res.end(body); };
  if (req.method === 'OPTIONS') return end(204, { dav: '1', allow: 'OPTIONS, PROPFIND, GET, HEAD, PUT, DELETE, MKCOL', 'access-control-allow-origin': 'app://obsidian.md', 'access-control-allow-headers': 'authorization, content-type, depth', 'access-control-allow-methods': 'OPTIONS, PROPFIND, GET, HEAD, PUT, DELETE, MKCOL' });
  if (!allowed(req.headers.authorization)) return end(401, { 'www-authenticate': 'Basic realm="coffre"' });
  let at; try { at = resolve(sub); } catch (_) { at = null; }
  if (!at) return end(404);
  const { rel, abs } = at;
  let st = null; try { st = fs.statSync(rel === null ? vault.DIR : abs); } catch (_) {}

  if (req.method === 'PROPFIND') {
    req.resume();
    if (!st) return end(404);
    const self = rel === null ? prefix + '/' : `${prefix}/${BASEDIR}/${rel ? enc(rel) + (st.isDirectory() ? '/' : '') : ''}`;
    const out = [entry(self, st)];
    if (st.isDirectory() && req.headers.depth !== '0') {
      if (rel === null) out.push(entry(`${prefix}/${BASEDIR}/`, st));
      else for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
        if (e.name.startsWith('.') || !(e.isFile() || e.isDirectory())) continue;
        const r = rel ? rel + '/' + e.name : e.name; let s; try { s = fs.statSync(path.join(abs, e.name)); } catch (_) { continue; }
        out.push(entry(`${prefix}/${BASEDIR}/${enc(r)}${e.isDirectory() ? '/' : ''}`, s));
      }
    }
    return end(207, { 'content-type': 'application/xml; charset=utf-8' }, `<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:">${out.join('')}</d:multistatus>`);
  }
  if (rel === null) return end(403);
  if (req.method === 'GET' || req.method === 'HEAD') {
    if (!st || !st.isFile()) return end(404);
    const head = { 'content-type': 'application/octet-stream', 'content-length': st.size, 'last-modified': st.mtime.toUTCString() };
    if (req.method === 'HEAD') return end(200, head);
    res.writeHead(200, { 'cache-control': 'private, no-store', ...head }); return fs.createReadStream(abs).on('error', () => res.destroy()).pipe(res);
  }
  const voice = rel === 'Voice' || rel.startsWith('Voice/');
  if (req.method === 'MKCOL') { if (st) return end(405); if (!voice) fs.mkdirSync(abs, { recursive: true }); return end(201); }
  if (req.method === 'PUT') {
    if (!rel || (st && st.isDirectory()) || BADNAME.test(path.basename(rel))) { req.resume(); return end(403); }
    const chunks = []; let n = 0;
    for await (const c of req) { n += c.length; if (n > MAX) return end(413); chunks.push(c); }
    const data = Buffer.concat(chunks);
    if (TEXT.test(rel) && vault.SECRET.test(data.toString('utf8'))) return end(403, {}, 'La note semble contenir un mot de passe ou une clé.');
    let target = abs, dest = rel;
    if (voice) { // Voice/ est régénéré : la version du téléphone est gardée à part au lieu d'écraser
      dest = '_conflits/' + rel; target = path.join(vault.DIR, dest);
    } else if (st) git(rel, 'avant écriture iPhone');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = path.join(path.dirname(target), `.tmp-${crypto.randomBytes(6).toString('hex')}`); fs.writeFileSync(tmp, data, { flag: 'wx' }); fs.renameSync(tmp, target);
    git(dest, 'écriture iPhone');
    return end(st ? 204 : 201);
  }
  if (req.method === 'DELETE') {
    req.resume();
    if (!rel) return end(403);
    if (!st) return end(404);
    if (voice) return end(204); // réapparaîtra à la prochaine synchro
    git(rel, 'avant suppression iPhone');
    if (st.isDirectory()) { try { fs.rmdirSync(abs); } catch (_) {} } // un dossier non vide n'est jamais effacé d'un bloc
    else { fs.unlinkSync(abs); git(rel, 'suppression iPhone'); }
    return end(204);
  }
  return end(405);
}
module.exports = { handle, setupUri, cred, allowed, BASEDIR };
