// Auto-modification : lecture sûre d'une arborescence, empreinte et copie. Commun à l'app et au déployeur.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const TREES = ['app', 'tests', 'docs'];
const skip = n => n === '.web.env' || n === 'deploy.log' || n === 'node_modules' || n.endsWith('.env') || n.startsWith('.tmp');
// Map chemin relatif -> contenu. Refuse les liens et tout ce qui n'est pas un fichier : le dossier de travail est écrit par le bac à sable.
function read(root) {
  const out = new Map(); let total = 0; const real = fs.realpathSync(root);
  const walk = rel => {
    for (const n of fs.readdirSync(path.join(root, rel)).sort()) {
      if (skip(n)) continue; const r = rel + '/' + n, abs = path.join(root, r), st = fs.lstatSync(abs);
      if (st.isDirectory()) { walk(r); continue; }
      if (!st.isFile()) throw new Error('fichier refusé (lien ou spécial) : ' + r);
      const fd = fs.openSync(abs, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      try {
        if (fs.existsSync('/proc/self/fd') && !fs.readlinkSync('/proc/self/fd/' + fd).startsWith(real + '/')) throw new Error('chemin hors du dossier : ' + r);
        const s = fs.fstatSync(fd); if (!s.isFile() || s.size > 5e6 || (total += s.size) > 30e6 || out.size >= 600) throw new Error('trop gros ou trop de fichiers : ' + r);
        out.set(r, fs.readFileSync(fd));
      } finally { fs.closeSync(fd); }
    }
  };
  for (const t of TREES) { let st; try { st = fs.lstatSync(path.join(root, t)); } catch (_) { continue; } if (!st.isDirectory()) throw new Error(t + ' n\'est pas un dossier'); walk(t); }
  return out;
}
const hash = files => { const h = crypto.createHash('sha256'); for (const [k, v] of [...files].sort((a, b) => a[0] < b[0] ? -1 : 1)) h.update(k + '\0' + v.length + '\0').update(v); return h.digest('hex'); };
const changes = (from, to) => [...new Set([...from.keys(), ...to.keys()])].sort().filter(k => !from.has(k) || !to.has(k) || !from.get(k).equals(to.get(k)));
// écrit `files` sous root (dossier non partagé avec le bac à sable), remplacement atomique par fichier
function write(root, files) { for (const [r, v] of files) { const f = path.join(root, r); fs.mkdirSync(path.dirname(f), { recursive: true }); const tmp = f + '.tmp-su'; fs.rmSync(tmp, { force: true }); fs.writeFileSync(tmp, v, { flag: 'wx', mode: 0o664 }); fs.renameSync(tmp, f); } }
function sync(root, want) { const cur = read(root), ch = changes(cur, want); write(root, new Map(ch.filter(k => want.has(k)).map(k => [k, want.get(k)]))); for (const k of ch) if (!want.has(k)) fs.rmSync(path.join(root, k), { force: true }); return ch; }
module.exports = { TREES, read, hash, changes, write, sync };
