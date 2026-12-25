// Case « Accès root » : approbation, refus, coche, décoche, persistance. Sans pod ni conteneur. Usage : node tests/root_e2e.js
const { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'ba-')), PORT = 3916, MOCK = 18083, APP = path.resolve(__dirname, '..');
const hash = pw => 'scrypt$ab12$' + crypto.scryptSync(pw, 'ab12', 32).toString('hex');
fs.mkdirSync(T + '/app'); fs.writeFileSync(T + '/.pod_url', 'http://127.0.0.1:' + MOCK); fs.writeFileSync(T + '/.env', 'LLAMA_API_KEY=test-key-0123456789abcdef\nRUNPOD_API_KEY=x\n');
fs.writeFileSync(T + '/app/.web.env', `SESSION_SECRET=${crypto.randomBytes(32).toString('hex')}\nAPP_PASSWORD_HASH=${hash('pw-test')}\n`);
const env = { ...process.env, UNLIMITED_ROOT: T, POD_ROOT: T, APPS_ROOT: T, PROJECTS_DIR: T + '/projects', PORT, MOCK_PORT: MOCK, ROOT_SOCK: T + '/r.sock', ROOT_STATE: T + '/on.json', AGENT_USER: '', AGENT_HOME: T };
fs.writeFileSync(T + '/nodocker.js', "require(" + JSON.stringify(APP + '/app/sandbox') + ").cleanupAll = async () => {};");
const rootSvc = () => spawn('node', [APP + '/root/business-root.js'], { env, stdio: 'ignore' });
let rs = rootSvc();
const procs = [spawn('node', [APP + '/tests/mock_llm.js'], { env, stdio: 'inherit' }), spawn('node', ['-r', T + '/nodocker.js', APP + '/app/server.js'], { env, stdio: 'inherit' })];
const B = `http://127.0.0.1:${PORT}/businessagent`; let cookie = '', ok = 0, ko = 0;
const t = (n, c, x = '') => { if (c) { ok++; console.log('  ok  ', n); } else { ko++; console.log('  ÉCHEC', n, x); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const api = (p, o = {}) => fetch(B + p, { ...o, headers: { cookie, ...(o.headers || {}) } });
const post = (p, b, h = {}) => api(p, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(b || {}) });
async function turn(id, onApproval) {
  await post(`/api/convs/${id}/send`, { text: 'hostcmd' });
  const s = await api(`/api/convs/${id}/stream?from=0`), rd = s.body.getReader(), dec = new TextDecoder(); let buf = '', asked = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; buf += dec.decode(value, { stream: true }); let i;
    while ((i = buf.indexOf('\n\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 2); if (!l.startsWith('data:')) continue; const ev = JSON.parse(l.slice(5)); if (ev.type === 'approval') { asked++; await onApproval(ev); } if (['done', 'error', 'stopped'].includes(ev.type)) { rd.cancel(); const d = await (await api('/api/convs/' + id)).json(); return { asked, out: d.messages.filter(m => m.role === 'tool').pop().content }; } } }
}
const no = id => ev => post(`/api/convs/${id}/approve`, { token: ev.token, ok: false });
const isOn = async id => (await (await api(`/api/convs/${id}/root`)).json()).on;
(async () => {
  await sleep(1500);
  t('sans connexion → 401', (await fetch(B + '/api/convs/0123456789abcdef/root', { method: 'POST', body: '{"on":true}' })).status === 401);
  const r0 = await fetch(B + '/api/login', { method: 'POST', body: JSON.stringify({ password: 'pw-test' }) }); cookie = r0.headers.get('set-cookie').split(';')[0];
  const id = (await (await post('/api/convs')).json()).id, other = (await (await post('/api/convs')).json()).id;
  t('décochée par défaut', await isOn(id) === false);
  let r = await turn(id, no(id)); t('décochée, refus : rien exécuté', r.asked === 1 && !/HOTE_OK/.test(r.out), r.out);
  r = await turn(id, ev => post(`/api/convs/${id}/approve`, { token: ev.token, ok: true })); t('décochée, approuvée : exécutée', r.asked === 1 && /HOTE_OK/.test(r.out), r.out);
  t('autre origine ne peut pas cocher', (await post(`/api/convs/${id}/root`, { on: true }, { origin: 'https://autre.example.com' })).status === 403);
  r = await turn(id, () => post(`/api/convs/${id}/root`, { on: true })); t('cochée pendant une demande : exécutée', r.asked === 1 && /HOTE_OK/.test(r.out), r.out);
  r = await turn(id, () => {}); t('cochée : aucune validation', r.asked === 0 && /HOTE_OK/.test(r.out), r.out);
  t('une autre conversation reste décochée', await isOn(other) === false);
  rs.kill(); await sleep(400); rs = rootSvc(); await sleep(800); t('reste cochée après redémarrage', await isOn(id) === true);
  await post(`/api/convs/${id}/root`, { on: false });
  r = await turn(id, no(id)); t('décochée : validation à nouveau demandée', r.asked === 1 && !/HOTE_OK/.test(r.out), r.out);
  const raw = await new Promise(res => { const q = require('http').request({ socketPath: T + '/r.sock', path: '/run', method: 'POST' }, x => res(x.statusCode)); q.end(JSON.stringify({ scope: id, command: 'id', as: 'root' })); });
  t('service root : refuse « root » si décochée', raw === 403, raw);
})().catch(e => { ko++; console.error(e); }).finally(() => { procs.forEach(p => p.kill()); rs.kill(); fs.rmSync(T, { recursive: true, force: true }); console.log(`\n${ok} ok, ${ko} échec(s)`); process.exit(ko ? 1 : 0); });
