// Historique pour l'agent : journal par projet et par jour, et recherche dans les conversations passées.
// Le journal est écrit par le serveur (le modèle n'a pas à y penser) dans data/journal/<projet>/<AAAA-MM-JJ>.md,
// hors de /shared : le bac à sable ne peut pas y écrire (pas de lien symbolique piégé possible).
const fs = require('fs'), path = require('path');
const store = require('./store');
const JOURNAL = path.join(store.SHARED, '..', 'journal');

const oneLine = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
const fold = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const paris = (ts, opt) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', ...opt }).format(new Date(ts));
const day = ts => paris(ts, { year: 'numeric', month: '2-digit', day: '2-digit' });
const hour = ts => paris(ts, { hour: '2-digit', minute: '2-digit', hour12: false });
const args = c => { try { return JSON.parse(c.function.arguments) || {}; } catch (_) { return {}; } };

// une entrée à la fin d'un tour : demande, fichiers touchés, résultat
function record(id, msgs, from, result) {
  const run = msgs.slice(from), calls = run.flatMap(m => m.tool_calls || []);
  const text = calls.map(c => c.function.arguments).join('\n');
  const app = /\/apps\/([a-z0-9-]+)/.exec(text) || calls.filter(c => /_app$/.test(c.function.name)).map(c => /^([a-z0-9-]+)$/.exec(args(c).name || '')).find(Boolean);
  const project = (store.meta(id) || {}).project || (app ? app[1] : 'general');
  const files = [...new Set(run.flatMap(m => (m.files || []).map(f => f.path || f))
    .concat(calls.filter(c => /^(write|edit)_file$/.test(c.function.name)).map(c => args(c).path)).filter(Boolean).map(String))];
  const conv = store.meta(id) || {}, ask = run.find(m => m.role === 'user' && !m.hidden), now = Date.now();
  const entry = `## ${hour(now)} ${oneLine(conv.title, 70)} [${id}]\n- Demande : ${oneLine(ask && ask.content, 200)}\n` +
    (files.length ? `- Fichiers : ${oneLine(files.slice(0, 15).join(', '), 600)}\n` : '') +
    `- Actions : ${calls.length}\n- Résultat : ${result}\n\n`;
  const dir = path.join(JOURNAL, project);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.appendFileSync(path.join(dir, day(now) + '.md'), entry, { mode: 0o600 });
}

function entries(project) {
  let projects = []; try { projects = fs.readdirSync(JOURNAL); } catch (_) {}
  const out = [];
  for (const p of projects) {
    if (project && p !== project) continue;
    for (const f of fs.readdirSync(path.join(JOURNAL, p)).filter(f => f.endsWith('.md')))
      for (const e of fs.readFileSync(path.join(JOURNAL, p, f), 'utf8').split(/^(?=## )/m))
        if (e.startsWith('## ')) out.push({ project: p, date: f.slice(0, -3), text: e.trim() });
  }
  return out.sort((a, b) => (b.date + b.text.slice(3, 8)).localeCompare(a.date + a.text.slice(3, 8)));
}

// effacer une conversation efface aussi ses lignes de journal
function forget(id) {
  let projects = []; try { projects = fs.readdirSync(JOURNAL); } catch (_) {}
  for (const p of projects) for (const f of fs.readdirSync(path.join(JOURNAL, p))) {
    const file = path.join(JOURNAL, p, f), all = fs.readFileSync(file, 'utf8').split(/^(?=## )/m);
    const kept = all.filter(e => !e.split('\n')[0].endsWith(`[${id}]`));
    if (kept.length === all.length) continue;
    if (kept.join('').trim()) fs.writeFileSync(file, kept.join('')); else fs.rmSync(file);
  }
}

// ce qu'on cherche et relit d'un message : texte et commandes/chemins, pas les sorties d'outils ni le contenu des fichiers écrits
function readable(m) {
  if (m.role === 'tool' || m.hidden) return '';
  const calls = (m.tool_calls || []).map(c => { const a = args(c); return `[${c.function.name} ${oneLine(a.command || a.path || a.query || a.url || a.name, 160)}]`; });
  return [m.content || '', ...calls].join(' ').trim();
}

function search(current, a) {
  const words = fold(a.query).split(/\s+/).filter(Boolean), limit = Math.min(20, a.limit | 0 || 8);
  const project = a.project ? String(a.project) : '';
  const log = entries(project).filter(e => words.every(w => fold(e.text).includes(w))).slice(0, words.length ? limit : 20);
  const journal = log.map(e => `${e.date} [${e.project}] ${e.text}`).join('\n\n');
  if (!words.length) return journal || 'Journal vide' + (project ? ' pour le projet ' + project : '') + '. Cherche avec query dans les anciennes conversations.';
  const hits = [];
  for (const c of store.list()) {
    if (c.id === current) continue;
    const texts = store.messages(c.id).map(readable);
    const all = fold(c.title + ' ' + texts.join(' '));
    if (!words.every(w => all.includes(w)) || (project && !all.includes(fold(project)))) continue;
    let best = 0, score = 0;
    texts.forEach((t, i) => { const f = fold(t), s = words.filter(w => f.includes(w)).length; if (s > score) { score = s; best = i; } });
    const t = oneLine(texts[best], 100000), at = Math.max(0, fold(t).indexOf(words[0]) - 120);
    hits.push({ score, updated: c.updated, line: `- ${c.id} · ${day(c.updated)} · ${(store.meta(c.id) || {}).engine === 'claude' ? 'Claude' : 'RunPod'} · ${oneLine(c.title, 70)} · message ${best}\n  …${t.slice(at, at + 360)}…` });
  }
  hits.sort((x, y) => y.score - x.score || y.updated - x.updated);
  return [journal && '# Journal\n' + journal, hits.length && '# Conversations (history_read pour lire)\n' + hits.slice(0, limit).map(h => h.line).join('\n')]
    .filter(Boolean).join('\n\n') || 'Rien trouvé. Essaie moins de mots, ou un autre terme.';
}

function read(a) {
  const id = String(a.conversation || '');
  if (!store.exists(id)) throw new Error('conversation inconnue : ' + id);
  const msgs = store.messages(id), from = Math.max(0, a.from | 0);
  let out = '', i = from;
  for (; i < msgs.length && out.length < 9000; i++) { const t = readable(msgs[i]); if (t) out += `#${i} ${msgs[i].role} : ${oneLine(t, 900)}\n`; }
  return out + (i < msgs.length ? `[suite : from=${i}, ${msgs.length} messages en tout]` : '[fin]');
}

const DEFS = [
  { name: 'history_search', description: 'Retrouve le travail passé : journal par projet et par jour, et conversations précédentes. Sans query : les dernières entrées du journal. Utilise-le avant de reprendre un projet ou quand l\'utilisateur parle d\'un travail antérieur, au lieu de lui redemander.',
    parameters: { type: 'object', properties: { query: { type: 'string', description: 'mots cherchés (tous doivent apparaître)' }, project: { type: 'string', description: 'nom d\'app, ou general' }, limit: { type: 'integer' } } } },
  { name: 'history_read', description: 'Relit une conversation passée (messages et commandes, sans les sorties d\'outils).',
    parameters: { type: 'object', properties: { conversation: { type: 'string', description: 'identifiant donné par history_search' }, from: { type: 'integer', description: 'premier message (0)' } }, required: ['conversation'] } },
];
module.exports = { entries, record, search, read, forget, DEFS, JOURNAL };
