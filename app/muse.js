// Accès pour Muse : serveur MCP (HTTP, JSON), protégé par sa propre clé (data/muse.key). Lecture, plus la boîte de tâches.
// Donne le journal, les liens, la mémoire et les projets (lignes sensibles retirées) ; aucun extrait de conversation.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const store = require('./store'), journal = require('./journal'), memory = require('./memory'), projects = require('./projects'), tasks = require('./musetasks'), vault = require('./vault');
const KEYFILE = path.join(store.SHARED, '..', 'muse.key');
const LINKS = process.env.LINKS_FILE || path.join(__dirname, '..', 'data', 'links.json');
function key() { try { return fs.readFileSync(KEYFILE, 'utf8').trim(); } catch (_) { const k = crypto.randomBytes(32).toString('hex'); fs.writeFileSync(KEYFILE, k + '\n', { mode: 0o600, flag: 'wx' }); return k; } }
function allowed(header) { const got = Buffer.from(String(header || '').replace(/^Bearer\s+/i, '')), want = Buffer.from(key()); return got.length === want.length && crypto.timingSafeEqual(got, want); }
// dernier passage de Muse (pour afficher « connecté »)
const SEEN = path.join(store.SHARED, '..', 'muse-seen.json');
const seen = () => { try { return JSON.parse(fs.readFileSync(SEEN, 'utf8')); } catch (_) { return null; } };
const touch = (agent, what) => { try { fs.writeFileSync(SEEN, JSON.stringify({ ts: Date.now(), agent: String(agent || '').slice(0, 120), what: String(what || '').slice(0, 60) })); } catch (_) {} };
const str = { type: 'string' };
// lignes retirées de ce qui est donné à l'agent externe (MUSE_HIDE_REGEX, en plus des notes sensibles)
const HIDE = new RegExp(process.env.MUSE_HIDE_REGEX || 'transcription', 'i');
const clean = t => String(t || '').split('\n').filter(l => !vault.SENSITIVE.test(l) && !HIDE.test(l)).join('\n');
const TOOLS = [
  ['tasks_pending', 'Tâches que les agents t\'ont confiées et qui attendent. À appeler au début de chaque session et régulièrement.', {}, () => tasks.all().filter(t => t.from === 'agent' && (t.status === 'pending' || t.status === 'running')).map(tasks.show).join('\n\n') || '(aucune tâche en attente)'],
  ['task_take', 'Prendre une tâche avant de la commencer.', { id: str }, a => tasks.show(tasks.take(a.id))],
  ['task_done', 'Rendre le résultat d\'une tâche (ok=false si tu n\'as pas pu).', { id: str, result: str, ok: { type: 'boolean' } }, a => { tasks.finish(a.id, a.result, a.ok !== false); return 'résultat transmis'; }],
  ['send_message', 'Laisser un message ou une information à Loubard Agent (les agents le liront ; rien n\'est exécuté automatiquement).', { title: str, details: str }, a => { tasks.add({ title: a.title, details: a.details, from: 'muse' }); return 'message déposé'; }],
  ['journal_list', 'Jours du journal de bord, avec un aperçu.', {}, () => journal.list().slice(0, 60).map(x => `${x.date} : ${clean(journal.read(x.date)).replace(/^#+.*$/gm, '').replace(/\s+/g, ' ').trim().slice(0, 120)}`).join('\n') || '(journal vide)'],
  ['journal_read', 'Journal d\'un jour (AAAA-MM-JJ, aujourd\'hui par défaut).', { date: str }, a => clean(journal.read(a.date || journal.today())) || '(rien ce jour-là)'],
  ['links', 'Liens de toutes les plateformes et applications.', {}, () => { try { return JSON.parse(fs.readFileSync(LINKS, 'utf8')).flatMap(s => s.groups.map(g => `## ${g.title} (${s.site})\n` + g.links.map(l => `- ${l.name} : ${l.url} (${l.access}${l.note ? ' ; ' + l.note : ''})`).join('\n'))).join('\n\n'); } catch (_) { return '(annuaire indisponible)'; } }],
  ['memory', 'Mémoire commune : faits durables, préférences, décisions.', {}, () => clean(memory.read()) || '(vide)'],
  ['projects', 'Liste des projets.', {}, () => projects.list().map(p => `${p.name} (${p.chats} conversations)`).join('\n') || '(aucun projet)'],
  ['project_read', 'Instructions et notes (CLAUDE.md) d\'un projet.', { name: str }, a => projects.exists(a.name) ? clean(projects.instructions(a.name)) || '(pas de CLAUDE.md)' : 'projet inconnu'],
];
for (const d of vault.DEFS) TOOLS.push([d.name, d.description, d.parameters.properties, a => { const who = vault.profile('muse'); vault.touch('muse'); return vault.call(who, d.name, a); }]);
function rpc(m) {
  if (!m || typeof m !== 'object' || m.id === undefined) return null; // notification
  const ok = result => ({ jsonrpc: '2.0', id: m.id, result }), ko = (code, message) => ({ jsonrpc: '2.0', id: m.id, error: { code, message } });
  if (m.method === 'initialize') return ok({ protocolVersion: m.params?.protocolVersion || '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'loubard-agent', version: '1' } });
  if (m.method === 'ping') return ok({});
  if (m.method === 'tools/list') return ok({ tools: TOOLS.map(([name, description, props]) => ({ name, description, inputSchema: { type: 'object', properties: props }, annotations: { readOnlyHint: !/^(task_take|task_done|send_message|vault_write|vault_append)$/.test(name) } })) });
  if (m.method === 'tools/call') { const t = TOOLS.find(x => x[0] === m.params?.name); if (!t) return ko(-32602, 'outil inconnu');
    try { return ok({ content: [{ type: 'text', text: String(t[3](m.params.arguments || {})).slice(0, 40000) }] }); } catch (e) { return ok({ content: [{ type: 'text', text: e.message }], isError: true }); } }
  return ko(-32601, 'méthode inconnue');
}
module.exports = { key, allowed, rpc, seen, touch };
