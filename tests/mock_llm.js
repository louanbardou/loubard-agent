// Faux modèle OpenAI (stream + tool calls) scénarisé par mot-clé du dernier message utilisateur.
const http = require('http');
const KEY = 'test-key-0123456789abcdef';
const call = (name, args, i = 0) => ({ index: i, id: 'call_' + name + Math.random().toString(36).slice(2, 6), type: 'function', function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) } });
function plan(msgs) {
  let u = -1; msgs.forEach((m, i) => { if (m.role === 'user' && !(Array.isArray(m.content) && 0)) u = i; });
  const um = msgs[u]; const text = typeof um.content === 'string' ? um.content : (um.content.find(p => p.type === 'text') || {}).text || '';
  const hasImg = Array.isArray(um.content) && um.content.some(p => p.type === 'image_url');
  const tools = msgs.slice(u + 1).filter(m => m.role === 'tool'); const n = tools.length; const lastOut = n ? tools[n - 1].content : '';
  const T = (t) => ({ text: t }), C = (...c) => ({ calls: c });
  if (/tournait en boucle/.test(text)) return T('Repris proprement.');
  if (/degen/.test(text)) return { slow: 'abcdefghij '.repeat(300) };
  if (/plantest/.test(text)) return n === 0 ? C(call('plan', { steps: [{ t: 'a', s: 'doing' }, { t: 'b', s: 'todo' }], done_when: 'tout vu' })) : T('PLAN_VU=' + /Plan : \[~\] a/.test(lastOut) + ' ' + /Fini quand : tout vu/.test(lastOut));
  if (/errloop/.test(text)) return C(call('read_file', { path: 'nexiste/pas/' + Math.random().toString(36).slice(2, 5) }));
  if (/Tu n.as pas fini/.test(text)) return T('Terminé pour de bon.');
  if (/halfway/.test(text)) return T('Voici le plan seulement.');
  if (/annoncer une action/.test(text)) return T('Fait.');
  if (/réponse était vide/.test(text)) return T('Reprise ok.');
  if (/announce/.test(text)) return T('Je vais lancer la commande :');
  if (/emptyreply/.test(text)) return T('');
  if (hasImg) return T('IMAGE_RECUE');
  if (/pdf/.test(text)) return n === 0 ? C(call('write_file', { path: 'outputs/doc.html', content: '<h1>Rapport</h1><p>Bonjour é à ü</p>' })) : n === 1 ? C(call('make_pdf', { source: 'outputs/doc.html' })) : T('PDF prêt : ' + lastOut);
  if (/bigout/.test(text)) return n === 0 ? C(call('bash', { command: 'python3 -c "print(\'x\'*100000)"' })) : T('LEN=' + lastOut.length);
  if (/sleepy/.test(text)) return n === 0 ? C(call('bash', { command: 'sleep 60', timeout: 2 })) : T('OUT=' + lastOut);
  if (/forever/.test(text)) return n === 0 ? C(call('bash', { command: 'sleep 120', timeout: 300 })) : T('fini');
  if (/escape/.test(text)) return n === 0 ? C(call('read_file', { path: '../../../../etc/passwd' })) : n === 1 ? C(call('bash', { command: 'ln -s /etc/passwd leak.txt' })) : n === 2 ? C(call('read_file', { path: 'leak.txt' })) : n === 3 ? C(call('write_file', { path: '/etc/evil', content: 'x' })) : T('ESC=' + tools.map(t => t.content.slice(0, 60)).join('|'));
  if (/hostcmd/.test(text)) return n === 0 ? C(call('host_exec', { command: 'id -un; echo HOTE_OK', reason: 'test' })) : T('H=' + lastOut);
  if (/netprobe/.test(text)) return n === 0 ? C(call('bash', { command: 'curl -s -m 4 -o /dev/null -w "net=%{http_code}\\n" https://example.com; (timeout 3 bash -c "</dev/tcp/192.168.1.50/22" && echo LAN=OUVERT || echo LAN=bloque); (timeout 3 bash -c "</dev/tcp/172.30.0.1/3014" && echo HOTE=OUVERT || echo HOTE=bloque); ls /home /srv 2>&1 | head -3; id -u' })) : T(lastOut);
  if (/badjson/.test(text)) return n === 0 ? C(call('bash', '{"command": "echo hi"')) : T('RECU=' + lastOut.slice(0, 40));
  if (/unknowntool/.test(text)) return n === 0 ? C(call('rm_rf_everything', {})) : T('RECU=' + lastOut);
  if (/souvenir/.test(text)) return n === 0 ? C(call('history_search', { query: 'bash please' })) : n === 1 ? C(call('history_read', { conversation: (/[a-f0-9]{16}/.exec(lastOut) || [''])[0] })) : T('MEMOIRE ' + lastOut);
  if (/search/.test(text)) return n === 0 ? C(call('web_search', { query: 'llama.cpp github' })) : n === 1 ? C(call('web_fetch', { url: 'https://example.com' })) : T(lastOut.slice(0, 200));
  if (/multi/.test(text)) return n === 0 ? C(call('bash', { command: 'echo A' }, 0), call('bash', { command: 'echo B' }, 1)) : T('MULTI=' + tools.map(t => t.content.trim()).join(','));
  if (/loop|Change d.approche|RADICALEMENT/.test(text)) return C(call('bash', { command: 'echo again' }));
  if (/longtext/.test(text)) return { slow: Array.from({ length: 40 }, (_, i) => `Paragraphe ${i + 1} : lorem ipsum dolor sit amet, consectetur adipiscing elit, **gras** et \`code\`.\n\n`).join('') };
  if (/bash/.test(text)) return n === 0 ? C(call('bash', { command: 'echo hello; echo done > outputs/note.txt; python3 -c "import pandas;print(pandas.__version__)"' })) : T('résultat: ' + lastOut);
  return T('Bonjour, ceci est une réponse **markdown**.');
}
http.createServer((req, res) => {
  if (req.url === '/health') { res.end('ok'); return; }
  let b = ''; req.on('data', c => b += c); req.on('end', () => {
    if (req.headers.authorization !== 'Bearer ' + KEY) { res.writeHead(401); return res.end('{"error":"bad key"}'); }
    const j = JSON.parse(b); global.LAST = j; global.N = (global.N || 0) + 1;
    if (j.stream === false && /contrôleur/.test(j.messages[0].content)) { const inp = j.messages[1].content; res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ choices: [{ message: { content: /plan seulement/.test(inp) && !/Terminé pour de bon/.test(inp) ? '{"fini": false, "raison": "seul un plan a été donné"}' : '{"fini": true, "raison": ""}' } }] })); }
    if (j.stream === false) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ choices: [{ message: { content: 'RESUME_TEST : objectif de la session, fichiers /workspace/a.txt, etat actuel, prochaines etapes. '.repeat(3) } }] })); }
    if (req.url.includes('/__last')) return res.end(JSON.stringify(j)); const p = plan(j.messages.filter(m => m.role !== 'system'));
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = d => res.write('data: ' + JSON.stringify({ choices: [{ delta: d }] }) + '\n\n');
    if (j.chat_template_kwargs?.enable_thinking) send({ reasoning_content: 'je réfléchis… ' });
    if (p.slow) { (async () => { for (const w of p.slow.match(/.{1,14}/gs)) { send({ content: w }); await new Promise(r => setTimeout(r, 10)); } res.write('data: [DONE]\n\n'); res.end(); })(); return; }
    if (p.text) for (const w of p.text.match(/.{1,6}/gs)) send({ content: w });
    if (p.calls) for (const c of p.calls) { const a = c.function.arguments; send({ tool_calls: [{ index: c.index, id: c.id, type: 'function', function: { name: c.function.name, arguments: '' } }] }); for (const w of a.match(/.{1,12}/gs) || ['']) send({ tool_calls: [{ index: c.index, function: { arguments: w } }] }); }
    res.write('data: [DONE]\n\n'); res.end();
  });
}).listen(+(process.env.MOCK_PORT || 18081), '127.0.0.1');
