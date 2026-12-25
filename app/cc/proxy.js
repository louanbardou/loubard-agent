// Proxy local Claude Code -> llama-server (API Messages d'Anthropic). Tourne DANS le conteneur du bac à sable.
// La clé du pod arrive par l'entrée standard (jamais dans l'environnement ni dans les arguments).
// Il normalise ce que llama-server n'accepte pas : un seul message système au début, pas de champs propres à Claude.
const http = require('http'), https = require('https');
const up = new URL(process.argv[2]), MAXOUT = +process.argv[3] || 12000, PORT = +process.argv[4] || 18900, THINK = process.argv[5] || 'auto'; // '1' toujours, '0' jamais, 'auto' : seulement au début d'un tour ou après une erreur
let key = '';
const text = c => typeof c === 'string' ? c : Array.isArray(c) ? c.map(b => (b && b.text) || '').join('\n') : '';
const strip = o => { if (Array.isArray(o)) return o.map(strip); if (o && typeof o === 'object') { const r = {}; for (const [k, v] of Object.entries(o)) if (k !== 'cache_control') r[k] = strip(v); return r; } return o; };
function normalize(j) {
  j = strip(j);
  let sys = j.system != null ? text(j.system) : '';
  // des messages de rôle system au milieu de la liste (Claude Code en envoie) : le modèle de chat Qwen les refuse, on les fusionne dans le système du début
  const rest = [];
  for (const m of j.messages || []) { if (m && m.role === 'system') sys += (sys ? '\n\n' : '') + text(m.content); else rest.push(m); }
  j.messages = rest; if (sys) j.system = sys;
  for (const k of ['thinking', 'context_management', 'output_config', 'metadata', 'betas', 'service_tier']) delete j[k];
  j.max_tokens = Math.min(+j.max_tokens || MAXOUT, MAXOUT);
  const last = (j.messages || [])[(j.messages || []).length - 1], res = last && Array.isArray(last.content) ? last.content.filter(b => b && b.type === 'tool_result') : [];
  const think = THINK === '1' ? true : THINK === '0' ? false : (!res.length || res.some(b => b.is_error));
  j.chat_template_kwargs = { enable_thinking: think };
  return j;
}
http.createServer((req, res) => {
  const chunks = []; req.on('data', c => chunks.push(c));
  req.on('end', () => {
    let body = Buffer.concat(chunks);
    const path = req.url.split('?')[0];
    if (path === '/v1/messages/count_tokens') { let n = 0; try { n = Math.ceil(JSON.stringify(JSON.parse(body)).length / 3.5); } catch (_) {} res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ input_tokens: n })); }
    if (path !== '/v1/messages') { res.writeHead(404, { 'content-type': 'application/json' }); return res.end('{"error":{"message":"not found"}}'); }
    try { body = Buffer.from(JSON.stringify(normalize(JSON.parse(body)))); } catch (_) {}
    const u = https.request({ host: up.host, port: up.port || 443, path: '/v1/messages', method: 'POST', headers: { 'content-type': 'application/json', 'content-length': body.length, authorization: 'Bearer ' + key, 'x-api-key': key, 'anthropic-version': '2023-06-01' } }, ur => {
      res.writeHead(ur.statusCode, { 'content-type': ur.headers['content-type'] || 'application/json', 'cache-control': 'no-store' });
      if (ur.statusCode >= 400) { const o = []; ur.on('data', c => o.push(c)); ur.on('end', () => { let sh = ''; try { const j = JSON.parse(body); sh = (j.messages || []).map(m => m.role + ':' + (typeof m.content === 'string' ? 's' : (m.content || []).map(b => b.type).join('+'))).join(' | ') + ' sys=' + typeof j.system; } catch (_) {} process.stderr.write('UPSTREAM ' + ur.statusCode + ' ' + sh + ' ' + Buffer.concat(o).toString().slice(0, 400) + '\n'); }); }
      ur.pipe(res);
    });
    u.on('error', e => { if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { type: 'api_error', message: 'pod injoignable : ' + e.message } })); });
    res.on('close', () => u.destroy());
    u.end(body);
  });
}).listen(PORT, '127.0.0.1', () => { process.stdout.write('ready\n'); });
process.stdin.setEncoding('utf8'); let buf = '';
process.stdin.on('data', d => { buf += d; const i = buf.indexOf('\n'); if (i >= 0 && !key) key = buf.slice(0, i).trim(); });
process.stdin.on('end', () => process.exit(0)); // le serveur web a fermé le tuyau : on s'arrête
