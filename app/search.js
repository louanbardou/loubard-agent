// Recherche dans tous les chats et tous les fichiers (produits, envoyés, /shared, /projects), par nom et par contenu.
const fs = require('fs'), path = require('path');
const store = require('./store'), tools = require('./tools');
const fold = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const words = q => fold(q).split(/\s+/).filter(Boolean);
const TEXT = /\.(txt|md|markdown|csv|tsv|json|html?|css|js|mjs|ts|py|sh|yml|yaml|toml|xml|sql|swift|c|h|cpp|java|rs|go|rb|php|log|ini|conf|tex|svg|service)$/i;
const PROJECTS = process.env.PROJECTS_DIR || '/srv/businessagent/projects';
const snippet = (t, w) => { const s = String(t).replace(/\s+/g, ' '), i = Math.max(0, fold(s).indexOf(w) - 50); return s.slice(i, i + 160); };
function content(file, size) { // sans suivre de lien
  if (!TEXT.test(file) || size > 1e6) return '';
  try { const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK); try { return fs.fstatSync(fd).isFile() ? fs.readFileSync(fd, 'utf8') : ''; } finally { fs.closeSync(fd); } } catch (_) { return ''; }
}
function* all() {
  const convs = store.list();
  for (const c of convs) { const root = store.ws(c.id); for (const f of tools.walk(root, root)) if (!f.path.startsWith('tmp/')) yield { conv: c.id, title: c.title, path: f.path, abs: path.join(root, f.path), size: f.size, mtime: f.mtime }; }
  const any = convs[0] && convs[0].id;
  for (const [prefix, root, title] of [['/shared/', store.SHARED, 'Partagé'], ['/projects/', PROJECTS, 'Projets']])
    for (const f of tools.walk(root, root)) yield { conv: any, title, path: prefix + f.path, abs: path.join(root, f.path), size: f.size, mtime: f.mtime };
}
function files(q, limit = 300) {
  const w = words(q), out = [];
  for (const f of all()) {
    let snip = '';
    if (w.length) { const name = fold(f.path + ' ' + f.title); if (!w.every(x => name.includes(x))) { const t = content(f.abs, f.size), ft = fold(t); if (!t || !w.every(x => ft.includes(x) || name.includes(x))) continue; snip = snippet(t, w.find(x => ft.includes(x))); } }
    const { abs, ...rest } = f; out.push({ ...rest, snippet: snip });
  }
  return out.sort((a, b) => b.mtime - a.mtime).slice(0, limit);
}
function chats(q) {
  const w = words(q), hits = []; if (!w.length) return hits;
  for (const c of store.list()) {
    const texts = store.messages(c.id).filter(m => !m.hidden).map(m => (typeof m.content === 'string' ? m.content : '') + ' ' + (m.tool_calls || []).map(x => x.function.arguments).join(' '));
    const whole = fold(c.title + ' ' + texts.join(' ')); if (!w.every(x => whole.includes(x))) continue;
    const t = texts.find(t => fold(t).includes(w[0]));
    hits.push({ id: c.id, title: c.title, updated: c.updated, snippet: ((store.meta(c.id) || {}).engine === 'claude' ? 'Claude · ' : 'RunPod · ') + (t ? snippet(t, w[0]) : c.title) });
  }
  return hits.slice(0, 100);
}
module.exports = { files, chats };
