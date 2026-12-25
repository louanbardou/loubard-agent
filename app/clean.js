// Tout fichier qui sort des sites passe par ici. Le nettoyage (clean/clean.py) tourne dans un conteneur
// sans réseau (image du bac à sable). En cas d'échec on refuse : l'original n'est jamais livré.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { execFile } = require('child_process');
const ROOT = process.env.UNLIMITED_ROOT || path.resolve(__dirname, '..');
const IMAGE = process.env.SANDBOX_IMAGE || 'unlimited-sandbox';
const CODE = path.resolve(__dirname, '..', 'clean');
const CACHE = path.join(ROOT, 'data', 'clean-cache');
const VERSION = crypto.createHash('sha1').update(fs.readFileSync(path.join(CODE, 'clean.py'))).digest('hex').slice(0, 8);

const pending = new Map(); let running = 0; const queue = [];
const slot = () => new Promise(r => { if (running < 3) { running++; r(); } else queue.push(r); });
const free = () => { const n = queue.shift(); if (n) n(); else running--; };

function docker(src, dir, out, name) {
  return new Promise((ok, ko) => execFile('docker', ['run', '--rm', '--network', 'none', '--user', `${process.getuid()}:${process.getgid()}`,
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--memory', '2g', '--pids-limit', '128', '-e', 'PYTHONDONTWRITEBYTECODE=1',
    '-v', CODE + ':/clean:ro', '-v', src + ':/in:ro', '-v', dir + ':/out', IMAGE, 'python3', '/clean/clean.py', '/in', '/out/' + out, name],
  { timeout: 180000 }, (e, so, se) => e ? ko(new Error((se || e.message).trim().slice(-300))) : ok()));
}

// renvoie le chemin d'une copie sans métadonnées (mise en cache tant que la source ne change pas)
async function cleaned(src, name = path.basename(src)) {
  const real = fs.realpathSync(src), st = fs.statSync(real);
  const key = crypto.createHash('sha256').update([VERSION, real, st.size, st.mtimeMs, st.ino, name].join('\0')).digest('hex');
  const dest = path.join(CACHE, key);
  if (fs.existsSync(dest)) return dest;
  if (!pending.has(key)) pending.set(key, (async () => {
    await slot();
    try { fs.mkdirSync(CACHE, { recursive: true, mode: 0o700 }); await docker(real, CACHE, key, name); return dest; }
    finally { free(); pending.delete(key); }
  })());
  return pending.get(key);
}

// purge : rien ne reste plus de 24 h dans le cache
setInterval(() => { try { for (const f of fs.readdirSync(CACHE)) { const p = path.join(CACHE, f); if (Date.now() - fs.statSync(p).ctimeMs > 24 * 3600e3) fs.unlinkSync(p); } } catch (_) {} }, 3600e3).unref();
module.exports = { cleaned };
