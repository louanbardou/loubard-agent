// Service root de BusinessAgent. Exécute les commandes sur le serveur :
//   as = 'user' : utilisateur sans privilèges (bizagent) ; l'approbation est demandée par l'interface
//   as = 'root' : seulement si la case « Accès root » de la conversation est cochée
// L'état des cases est gardé ici, dans un dossier root. Installé en copie root (/usr/local/lib).
const http = require('http'), fs = require('fs');
const { spawn } = require('child_process');
const SOCK = process.env.ROOT_SOCK || '/run/businessagent-root/sock';
const STATE = process.env.ROOT_STATE || '/var/lib/businessagent-root/on.json';
const USER = process.env.AGENT_USER ?? 'bizagent';
const HOME = process.env.AGENT_HOME || '/srv/businessagent';
const PATH_ = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/snap/bin';
const on = new Set((() => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch (_) { return []; } })());
const save = () => { fs.writeFileSync(STATE + '.tmp', JSON.stringify([...on]), { mode: 0o600 }); fs.renameSync(STATE + '.tmp', STATE); };
const send = (res, code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };

const srv = http.createServer(async (req, res) => {
  try {
    let raw = ''; for await (const c of req) { raw += c; if (raw.length > 20000) return send(res, 413, { error: 'trop long' }); }
    const b = raw ? JSON.parse(raw) : {}; const scope = String(b.scope || '');
    if (!/^[a-f0-9]{16}$/.test(scope)) return send(res, 400, { error: 'portée invalide' });
    if (req.url === '/status') return send(res, 200, { on: on.has(scope) });
    if (req.url === '/set') { const v = b.on === true; if (v !== on.has(scope)) { v ? on.add(scope) : on.delete(scope); save(); console.log(v ? 'root coché' : 'root décoché', scope); } return send(res, 200, { on: v }); }
    if (req.url === '/run') {
      const root = b.as === 'root';
      if (root && !on.has(scope)) return send(res, 403, { error: 'la case « Accès root » est décochée' });
      const command = String(b.command || ''); console.log(root ? 'ROOT' : 'USER', scope, JSON.stringify(command));
      let argv = ['timeout', '-k', '5', '600', 'bash', '-c', command];
      // setpriv : bizagent avec ses seuls groupes, sans possibilité de regagner des droits
      if (!root && USER) argv = ['setpriv', '--reuid=' + USER, '--regid=' + USER, '--init-groups', '--no-new-privs', '--', ...argv];
      const c = spawn(argv[0], argv.slice(1), { cwd: fs.existsSync(HOME) ? HOME : '/tmp', env: { PATH: PATH_, HOME: root ? '/root' : HOME + '/home', LANG: 'C.UTF-8', DEBIAN_FRONTEND: 'noninteractive' }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
      let out = '', done = false; const add = d => { if (out.length < 200e3) out += d; };
      c.stdout.on('data', add); c.stderr.on('data', add);
      const kill = () => { if (!done) { try { process.kill(-c.pid, 'SIGKILL'); } catch (_) {} } };
      res.on('close', kill); // bouton Stop
      const finish = code => { if (done) return; done = true; console.log('fin', scope, 'code', code); send(res, 200, { code, out }); };
      c.on('exit', code => setTimeout(() => finish(code), 200)); c.on('close', finish); c.on('error', e => { out += e; finish(1); });
      return;
    }
    send(res, 404, { error: 'inconnu' });
  } catch (e) { console.error(e.message); if (!res.headersSent) send(res, 500, { error: 'erreur' }); }
});
srv.requestTimeout = 0;
try { fs.unlinkSync(SOCK); } catch (_) {}
srv.listen(SOCK, () => { fs.chmodSync(SOCK, 0o660); if (process.env.ROOT_SOCK_GID) fs.chownSync(SOCK, process.getuid(), +process.env.ROOT_SOCK_GID); console.log('businessagent-root sur ' + SOCK); });
