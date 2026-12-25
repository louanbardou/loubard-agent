// Bibliothèque de skills : /shared/skills/<nom>/SKILL.md, commune à tous les moteurs.
// Le dossier est modifiable depuis le bac à sable : aucun lien symbolique n'est suivi.
const fs = require('fs'), path = require('path');
const store = require('./store');
const DIR = path.join(store.SHARED, 'skills');
const okName = n => typeof n === 'string' && /^[a-z0-9][a-z0-9-]{1,40}$/.test(n);
const isDir = p => { try { return fs.lstatSync(p).isDirectory(); } catch (_) { return false; } };
const mk = p => { if (!isDir(p)) fs.mkdirSync(p, { mode: 0o777 }); try { fs.chmodSync(p, 0o777); } catch (_) {} };
const dirOf = n => { if (!okName(n)) throw new Error('nom de skill invalide (a-z, 0-9, -)'); if (!isDir(DIR)) throw new Error('bibliothèque indisponible'); return path.join(DIR, n); };
function raw(n) {
  const d = dirOf(n); if (!isDir(d)) throw new Error('skill inconnu : ' + n);
  const fd = fs.openSync(path.join(d, 'SKILL.md'), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try { const s = fs.fstatSync(fd); if (!s.isFile() || s.size > 200e3) throw new Error('SKILL.md illisible'); return fs.readFileSync(fd, 'utf8'); } finally { fs.closeSync(fd); }
}
function parse(t) {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(t); if (!m) return { description: '', body: t };
  const d = /^description:\s*(.*)$/m.exec(m[1]); return { description: d ? d[1].trim().replace(/^"(.*)"$/, '$1') : '', body: m[2].replace(/^\n+/, '') };
}
const read = n => ({ name: n, ...parse(raw(n)) });
function list() {
  let ents = []; try { ents = fs.readdirSync(DIR, { withFileTypes: true }); } catch (_) {}
  const out = []; for (const e of ents) if (e.isDirectory() && okName(e.name)) { try { out.push({ name: e.name, description: read(e.name).description }); } catch (_) {} }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
function save(n, description, body) {
  const d = dirOf(n); description = String(description || '').replace(/\s+/g, ' ').trim().slice(0, 500); body = String(body || '').trim();
  if (!description || !body) throw new Error('description et contenu requis'); if (body.length > 100e3) throw new Error('skill trop long');
  mk(d); const tmp = path.join(d, '.tmp-' + process.pid + '-' + Date.now());
  fs.writeFileSync(tmp, `---\nname: ${n}\ndescription: ${description}\n---\n\n${body}\n`, { flag: 'wx', mode: 0o666 }); fs.chmodSync(tmp, 0o666);
  fs.renameSync(tmp, path.join(d, 'SKILL.md'));
}
function remove(n) { const d = dirOf(n); if (!isDir(d)) throw new Error('skill inconnu : ' + n); fs.rmSync(d, { recursive: true, force: true }); }
// les skills livrés avec l'application entrent dans la bibliothèque au premier démarrage
function seed() {
  fs.mkdirSync(store.SHARED, { recursive: true }); if (isDir(DIR)) return; mk(DIR);
  const src = path.join(__dirname, 'cc', 'skills');
  for (const n of fs.readdirSync(src)) { try { const p = parse(fs.readFileSync(path.join(src, n, 'SKILL.md'), 'utf8')); save(n, p.description, p.body); } catch (e) { console.error('skill', n, e.message); } }
}
const index = () => { const l = list(); return l.length ? '\n\n# Skill library\nBefore a task that matches one of these, call skill_read and follow it. When the user asks you to create or improve a skill, use skill_save.\n' + l.slice(0, 80).map(s => `- ${s.name}: ${s.description.slice(0, 200)}`).join('\n') : ''; };
module.exports = { list, read, save, remove, seed, index };
