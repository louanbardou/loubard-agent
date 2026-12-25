// Pont entre le serveur MCP (dans le bac à sable) et l'application web : requêtes reçues en TCP local, relayées
// sur stdout ; réponses lues sur stdin. Aucun droit ici : l'application applique la case « Accès root ».
const net = require('net'), rl = require('readline');
const waiting = new Map(); let n = 0;
rl.createInterface({ input: process.stdin }).on('line', l => { let m; try { m = JSON.parse(l); } catch (_) { return; } const s = waiting.get(m.n); if (s) { waiting.delete(m.n); s.end(l + '\n'); } }).on('close', () => process.exit(0));
net.createServer(sock => {
  let buf = ''; sock.setEncoding('utf8'); sock.on('error', () => {});
  sock.on('data', d => { buf += d; const i = buf.indexOf('\n'); if (i < 0) { if (buf.length > 2e6) sock.destroy(); return; } let m; try { m = JSON.parse(buf.slice(0, i)); } catch (_) { return sock.destroy(); } buf = '';
    const k = ++n; waiting.set(k, sock); process.stdout.write(JSON.stringify({ n: k, name: String(m.name), args: m.args || {} }) + '\n'); });
}).listen(+process.argv[2], '127.0.0.1', () => process.stdout.write('{"ready":true}\n'));
