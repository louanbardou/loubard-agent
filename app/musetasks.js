// Boîte aux lettres avec Muse : les agents déposent des tâches, Muse les prend et rend le résultat.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const store = require('./store');
const FILE = path.join(store.SHARED, '..', 'muse-tasks.json'); // hors du bac à sable
const all = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (_) { return []; } };
const save = l => { fs.writeFileSync(FILE + '.tmp', JSON.stringify(l.slice(-300)), { mode: 0o600 }); fs.renameSync(FILE + '.tmp', FILE); };
const line = (t, n) => String(t || '').trim().slice(0, n);
function add({ title, details, from, conv }) {
  title = line(title, 200); if (!title) throw new Error('titre requis'); const l = all();
  if (l.filter(t => t.from === 'agent' && t.status !== 'done' && t.status !== 'failed').length >= 50) throw new Error('trop de tâches en attente chez Muse');
  if (from === 'muse' && l.filter(t => t.from === 'muse' && Date.now() - t.created < 3600e3).length >= 30) throw new Error('trop de messages en une heure');
  const t = { id: crypto.randomBytes(5).toString('hex'), title, details: line(details, 8000), from: from || 'agent', conv: conv || null, status: 'pending', created: Date.now() };
  l.push(t); save(l); return t;
}
function update(id, patch) { const l = all(), t = l.find(x => x.id === id); if (!t) throw new Error('tâche inconnue : ' + id); Object.assign(t, patch, { updated: Date.now() }); save(l); return t; }
function take(id) { const t = all().find(x => x.id === id); if (!t) throw new Error('tâche inconnue : ' + id); if (t.status !== 'pending') throw new Error('tâche déjà prise ou finie (' + t.status + ')'); return update(id, { status: 'running' }); }
// résultat de Muse : musedeliver.js le remet à la conversation d'origine dès qu'elle est libre
function finish(id, result, ok) {
  const prev = all().find(x => x.id === id); if (prev && (prev.status === 'done' || prev.status === 'failed')) return prev; // Muse rejoue parfois un appel
  return update(id, { status: ok ? 'done' : 'failed', result: line(result, 8000), delivered: false, read: false });
}
// boîte de réception de l'application : messages de Muse et résultats pas encore vus
const unread = () => all().filter(t => !t.read && (t.from === 'muse' || t.status === 'done' || t.status === 'failed')).length;
const markRead = () => { const l = all(); l.forEach(t => { if (t.from === 'muse' || t.status === 'done' || t.status === 'failed') t.read = true; }); save(l); };
const lastDelivered = () => all().filter(t => t.delivered && t.conv).sort((a, b) => b.delivered - a.delivered)[0] || null;
const show = t => `[${t.id}] ${t.status} · ${t.title}${t.details ? '\n  ' + t.details.replace(/\n/g, '\n  ') : ''}${t.result ? '\n  Résultat : ' + t.result : ''}`;
module.exports = { all, add, take, finish, show, mark: update, unread, markRead, lastDelivered };
