// Projets, comme avec Claude Code : un dossier /projects/<nom> avec son CLAUDE.md ; les conversations s'y rattachent.
const fs = require('fs'), path = require('path');
const store = require('./store');
const DIR = process.env.PROJECTS_DIR || '/srv/businessagent/projects';
const okName = n => typeof n === 'string' && /^[a-z0-9][a-z0-9_-]{0,40}$/i.test(n);
const isDir = p => { try { return fs.lstatSync(p).isDirectory(); } catch (_) { return false; } };
const dir = n => { if (!okName(n)) throw new Error('nom de projet invalide (lettres, chiffres, - et _)'); return path.join(DIR, n); };
const exists = n => okName(n) && isDir(path.join(DIR, n));
function instructions(n) { if (!exists(n)) return ''; try { const fd = fs.openSync(path.join(dir(n), 'CLAUDE.md'), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK); try { const s = fs.fstatSync(fd); return s.isFile() && s.size < 200e3 ? fs.readFileSync(fd, 'utf8') : ''; } finally { fs.closeSync(fd); } } catch (_) { return ''; } }
function setInstructions(n, text) { if (!exists(n)) throw new Error('projet inconnu'); const tmp = path.join(dir(n), `.tmp-${process.pid}-${Date.now()}`); fs.writeFileSync(tmp, String(text).slice(0, 100e3), { flag: 'wx', mode: 0o664 }); fs.renameSync(tmp, path.join(dir(n), 'CLAUDE.md')); }
function create(n) { const d = dir(n); if (fs.existsSync(d)) throw new Error('ce projet existe déjà'); fs.mkdirSync(d, { recursive: true }); setInstructions(n, `# ${n}\n\n## But\n\n## Règles\n`); }
function list() {
  let ents = []; try { ents = fs.readdirSync(DIR, { withFileTypes: true }); } catch (_) {}
  const chats = store.list();
  return ents.filter(e => e.isDirectory() && okName(e.name)).map(e => ({ name: e.name, chats: chats.filter(c => c.project === e.name).length, updated: Math.max(0, ...chats.filter(c => c.project === e.name).map(c => c.updated)) }))
    .sort((a, b) => b.updated - a.updated || a.name.localeCompare(b.name));
}
const prompt = n => !exists(n) ? '' : `\n\n# Current project: ${n}\nWork inside /projects/${n}/ (your working directory): keep all code, documents and notes of this project there, not in /workspace. Only files meant to be downloaded also go in /workspace/outputs/. Keep /projects/${n}/CLAUDE.md up to date with lasting facts about the project.\n## CLAUDE.md\n${instructions(n).slice(0, 8000)}`;
module.exports = { DIR, list, create, exists, instructions, setInstructions, prompt };
