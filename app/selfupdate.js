// L'agent modifie sa propre plateforme : copie de travail dans le projet « loubard-agent », mise en ligne par un service à part.
// Ce fichier est la porte : il n'est pas modifiable par auto-mise à jour.
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const { execFileSync } = require('child_process');
const store = require('./store'), lib = require('./selfupdate-lib');
const LIVE = path.resolve(__dirname, '..');
const DATA = path.join(store.SHARED, '..'), STATE = path.join(DATA, 'deploy');
const PROJECTS = process.env.PROJECTS_DIR || '/srv/businessagent/projects';
const NAME = 'loubard-agent', WS = path.join(PROJECTS, NAME);
const enabled = () => fs.existsSync(path.join(STATE, 'enabled')); // posé par deploy/selfupdate-install.sh
const rj = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } };

const GUIDE = `# Projet ${NAME} : l'application elle-même
Copie de travail du code en ligne (app/, tests/, docs/). Modifie ces fichiers, puis appelle \`app_deploy\`.
- \`app_workspace\` rafraîchit la copie depuis la version en ligne : à appeler AVANT de commencer.
- Ne touche pas à app/selfupdate*.js (refusé). Les services système (deploy/, root/) ne sont pas modifiables ici.
- Interface : app/index.html, app/static/app.js, app/static/style.css. Serveur : app/server.js, app/agent.js, app/tools.js.
- Vérifie avec \`node --check fichier.js\`. Fais de petites modifications, une demande à la fois.
- \`app_deploy\` : tests, mise en ligne quand aucune réponse n'est en cours, retour automatique à l'ancienne version si l'app ne répond plus.
- Page de secours (si l'app est cassée) : ${(process.env.PUBLIC_URL || '')}/businessagent-secours
`;

function refresh(force) {
  const prev = rj(path.join(STATE, 'ws.json'));
  let dirty = false; if (prev && fs.existsSync(WS)) { try { dirty = lib.hash(lib.read(WS)) !== prev.hash; } catch (_) { dirty = true; } }
  const live = lib.read(LIVE), base = lib.hash(live);
  if (dirty && !force) return { output: `La copie /projects/${NAME} contient des modifications non mises en ligne${prev.base !== base ? ' (et la version en ligne a changé depuis : elles ne pourront plus être déployées telles quelles)' : ''}. Déploie-les avec app_deploy, ou rappelle app_workspace avec discard=true pour les abandonner.`, error: true };
  fs.mkdirSync(PROJECTS, { recursive: true });
  // construite à côté puis renommée : on n'écrit jamais à travers un dossier que le bac à sable peut modifier
  const tmp = fs.mkdtempSync(path.join(STATE, 'ws-'));
  lib.write(tmp, live); fs.writeFileSync(path.join(tmp, 'CLAUDE.md'), GUIDE); fs.chmodSync(tmp, 0o775);
  for (const d of [tmp, ...fs.readdirSync(tmp, { recursive: true }).map(x => path.join(tmp, x))]) if (fs.statSync(d).isDirectory()) fs.chmodSync(d, 0o775);
  const old = path.join(STATE, 'ws-old-' + Date.now()); let moved = false;
  try { fs.renameSync(WS, old); moved = true; } catch (e) { if (e.code !== 'ENOENT') throw e; }
  fs.renameSync(tmp, WS); if (moved) fs.rmSync(old, { recursive: true, force: true });
  fs.writeFileSync(path.join(STATE, 'ws.json'), JSON.stringify({ base, hash: lib.hash(lib.read(WS)) }));
  return { output: `Copie à jour dans /projects/${NAME} (${live.size} fichiers). Lis son CLAUDE.md, modifie, puis app_deploy.` };
}

// photographie figée de la copie de travail + résumé des différences (ce que l'utilisateur approuve est ce qui sera déployé)
function prepare() {
  const prev = rj(path.join(STATE, 'ws.json')); if (!prev) throw new Error('appelle d\'abord app_workspace');
  const live = lib.read(LIVE); if (lib.hash(live) !== prev.base) throw new Error('la version en ligne a changé depuis app_workspace : note tes modifications, rappelle app_workspace avec discard=true et refais-les');
  const cand = lib.read(WS), ch = lib.changes(live, cand);
  if (!ch.length) throw new Error('aucune modification à mettre en ligne');
  const bad = ch.filter(k => /^app\/selfupdate[^/]*\.js$/.test(k)); if (bad.length) throw new Error('fichiers protégés, modification refusée : ' + bad.join(', '));
  if (!cand.has('app/server.js') || !cand.has('app/static/app.js') || !cand.has('tests/root_e2e.js')) throw new Error('fichiers essentiels manquants');
  const id = Date.now().toString(36) + crypto.randomBytes(4).toString('hex'), dir = path.join(STATE, 'cand', id);
  lib.write(dir, cand);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'su-')); let diff = '';
  for (const k of ch) {
    fs.writeFileSync(tmp + '/a', live.get(k) || ''); fs.writeFileSync(tmp + '/b', cand.get(k) || '');
    try { execFileSync('git', ['diff', '--no-index', '--no-color', 'a', 'b'], { cwd: tmp, encoding: 'utf8' }); }
    catch (e) { diff += `\n=== ${!live.has(k) ? 'AJOUT' : !cand.has(k) ? 'SUPPRESSION' : 'MODIF'} ${k}\n` + String(e.stdout || '').split('\n').slice(4).join('\n'); }
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  return { id, dir, base: prev.base, files: ch, summary: `Mise en ligne de l'application (${ch.length} fichier(s)) : ${ch.join(', ')}\n` + (diff.length > 8000 ? diff.slice(0, 8000) + `\n… (${diff.length - 8000} caractères de plus)` : diff) };
}
function submit(c, conv, note) {
  fs.mkdirSync(path.join(STATE, 'queue'), { recursive: true });
  const f = path.join(STATE, 'queue', c.id + '.json');
  fs.writeFileSync(f + '.tmp', JSON.stringify({ id: c.id, conv, note: String(note || '').replace(/\s+/g, ' ').slice(0, 150), base: c.base, files: c.files, ts: Date.now() })); fs.renameSync(f + '.tmp', f);
}
const discard = c => fs.rmSync(c.dir, { recursive: true, force: true });

// résultats du déployeur → note dans la conversation d'origine
function report() {
  const dir = path.join(STATE, 'results'); let l = []; try { l = fs.readdirSync(dir).filter(f => f.endsWith('.json')); } catch (_) { return; }
  for (const f of l) {
    const r = rj(path.join(dir, f)); if (!r) continue;
    if (r.conv && store.exists(r.conv)) { if (store.meta(r.conv).running) continue; const m = store.messages(r.conv); m.push({ role: 'notice', content: r.message, error: !r.ok, ts: Date.now() }); store.saveMessages(r.conv, m); }
    fs.renameSync(path.join(dir, f), path.join(dir, f + '.lu'));
  }
}
function start() {
  if (!enabled()) return;
  const skills = require('./skills');
  try { if (!skills.list().some(s => s.name === 'modifier-l-app')) skills.save('modifier-l-app', 'Quand l\'utilisateur demande de changer, corriger ou améliorer l\'application Loubard Agent elle-même', '1. `app_workspace`.\n2. Modifie les fichiers de /projects/loubard-agent (lis son CLAUDE.md).\n3. `node --check` sur chaque .js modifié.\n4. `app_deploy` avec une phrase qui dit ce qui change.\nLa mise en ligne a lieu après ta réponse ; dis-le, et donne la page de secours ' + (process.env.PUBLIC_URL || '') + '/businessagent-secours.'); } catch (e) { console.error('skill auto-modification :', e.message); }
  report(); setInterval(() => { try { report(); } catch (e) { console.error('selfupdate :', e.message); } }, 10000).unref();
}
module.exports = { NAME, enabled, refresh, prepare, submit, discard, start };
