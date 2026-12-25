// Stockage : data/convs/<id>/{meta.json, messages.json, workspace/}
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const DATA = path.join(process.env.UNLIMITED_ROOT || path.resolve(__dirname, '..'), 'data', 'convs');
fs.mkdirSync(DATA, { recursive: true, mode: 0o700 });
const SHARED = path.join(DATA, '..', 'shared'); // dossier permanent commun à toutes les conversations (/shared)
fs.mkdirSync(SHARED, { recursive: true, mode: 0o700 });
const okId = id => /^[a-f0-9]{16}$/.test(id || '');
const dir = id => path.join(DATA, id);
const ws = id => path.join(dir(id), 'workspace');
const wj = (f, o) => { const t = f + '.tmp'; fs.writeFileSync(t, JSON.stringify(o)); fs.renameSync(t, f); };
const rj = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return d; } };
function create(title) {
  const id = crypto.randomBytes(8).toString('hex');
  fs.mkdirSync(path.join(ws(id), 'outputs'), { recursive: true, mode: 0o777 }); fs.mkdirSync(path.join(ws(id), 'uploads'), { recursive: true, mode: 0o777 });
  fs.chmodSync(ws(id), 0o777); fs.chmodSync(path.join(ws(id), 'outputs'), 0o777); fs.chmodSync(path.join(ws(id), 'uploads'), 0o777);
  const meta = { id, title: title || 'Nouvelle conversation', created: Date.now(), updated: Date.now(), thinking: true };
  wj(path.join(dir(id), 'meta.json'), meta); wj(path.join(dir(id), 'messages.json'), []); return meta;
}
const exists = id => okId(id) && fs.existsSync(path.join(dir(id), 'meta.json'));
const meta = id => rj(path.join(dir(id), 'meta.json'), null);
const saveMeta = (id, m) => wj(path.join(dir(id), 'meta.json'), m);
const messages = id => rj(path.join(dir(id), 'messages.json'), []);
const saveMessages = (id, m) => { wj(path.join(dir(id), 'messages.json'), m); const x = meta(id); if (x) { x.updated = Date.now(); saveMeta(id, x); } };
const list = () => fs.readdirSync(DATA).filter(okId).map(meta).filter(Boolean).sort((a, b) => b.updated - a.updated);
const remove = id => fs.rmSync(dir(id), { recursive: true, force: true });
module.exports = { SHARED, create, exists, meta, saveMeta, messages, saveMessages, list, remove, ws, okId };
