// Serveur MCP (stdio) des outils BusinessAgent pour le moteur Claude : serveur, apps, VM, historique, plan.
const net = require('net'), rl = require('readline').createInterface({ input: process.stdin });
const TOOLS = JSON.parse(process.env.BA_TOOLS || '[]'), PORT = +process.env.BA_PORT;
const send = o => process.stdout.write(JSON.stringify(o) + '\n');
const relay = (name, args) => new Promise(res => {
  let buf = ''; const s = net.connect(PORT, '127.0.0.1', () => s.write(JSON.stringify({ name, args }) + '\n'));
  s.setEncoding('utf8'); s.on('data', d => buf += d);
  s.on('end', () => { try { res(JSON.parse(buf)); } catch (_) { res({ output: 'réponse illisible', error: true }); } });
  s.on('error', e => res({ output: 'application injoignable : ' + e.message, error: true }));
});
rl.on('line', async line => {
  let m; try { m = JSON.parse(line); } catch (_) { return; }
  if (m.id === undefined) return;
  const reply = result => send({ jsonrpc: '2.0', id: m.id, result });
  if (m.method === 'initialize') return reply({ protocolVersion: (m.params && m.params.protocolVersion) || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'ba', version: '1' } });
  if (m.method === 'tools/list') return reply({ tools: TOOLS });
  if (m.method === 'tools/call') { const r = await relay(m.params.name, m.params.arguments); return reply({ content: [{ type: 'text', text: String(r.output || '(aucune sortie)') }], isError: !!r.error }); }
  reply({});
});
