// Serveur MCP minimal (stdio) : l'outil « plan » (liste de tâches + critère de fin), car Claude Code n'expose pas sa liste de tâches en mode non interactif.
const fs = require('fs'), rl = require('readline').createInterface({ input: process.stdin });
const FILE = '/workspace/.home/plan.json';
const send = o => process.stdout.write(JSON.stringify(o) + '\n');
const TOOL = { name: 'plan', description: 'Enregistre ou met à jour le plan de la tâche : étapes avec leur état (todo, doing, done) et critère de fin vérifiable. À appeler EN PREMIER pour toute tâche de plus de 2 étapes, puis à chaque étape terminée.',
  inputSchema: { type: 'object', properties: { steps: { type: 'array', items: { type: 'object', properties: { t: { type: 'string' }, s: { type: 'string', enum: ['todo', 'doing', 'done'] } }, required: ['t', 's'] } }, done_when: { type: 'string', description: 'critère de fin vérifiable' } }, required: ['steps'] } };
rl.on('line', line => {
  let m; try { m = JSON.parse(line); } catch (_) { return; }
  if (m.id === undefined) return; // notification
  if (m.method === 'initialize') return send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: (m.params && m.params.protocolVersion) || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'plan', version: '1' } } });
  if (m.method === 'tools/list') return send({ jsonrpc: '2.0', id: m.id, result: { tools: [TOOL] } });
  if (m.method === 'tools/call') {
    const a = (m.params && m.params.arguments) || {}, steps = (Array.isArray(a.steps) ? a.steps : []).slice(0, 20).map(x => ({ t: String(x.t || '').slice(0, 200), s: ['todo', 'doing', 'done'].includes(x.s) ? x.s : 'todo' }));
    try { fs.writeFileSync(FILE, JSON.stringify({ steps, done_when: String(a.done_when || '').slice(0, 300) })); } catch (_) {}
    return send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: `Plan enregistré : ${steps.filter(x => x.s === 'done').length}/${steps.length} étapes faites.` }] } });
  }
  send({ jsonrpc: '2.0', id: m.id, result: {} });
});
