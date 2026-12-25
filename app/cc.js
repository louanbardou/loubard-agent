// Mode « Claude Code » (test) : le harnais de Claude Code (boucle, outils fichiers/shell, sous-agents, skills, hooks, compression)
// pilote le modèle du pod, dans le bac à sable de la conversation. Les événements sont convertis vers ceux de l'interface existante.
const { spawn, execFile } = require('child_process');
const fs = require('fs'), path = require('path');
const store = require('./store'), sandbox = require('./sandbox'), tools = require('./tools'), memory = require('./memory');
const LIB = path.join(__dirname, 'cc'), MODEL = 'qwen3.8-27b';
// outils de Claude Code inutiles ici (ou qui ne marchent pas hors des serveurs d'Anthropic) : ils alourdiraient chaque requête
const DISALLOWED = 'CronCreate,CronDelete,CronList,EnterWorktree,ExitWorktree,ScheduleWakeup,NotebookEdit,ReportFindings,Workflow,Monitor,ListAgents,SendMessage,ToolSearch,WebSearch';
const NAMES = { Bash: 'bash', Write: 'write_file', Edit: 'edit_file', Read: 'read_file', WebFetch: 'web_fetch', mcp__plan__plan: 'plan' };

function mapCall(c) { // appel d'outil Claude Code -> format de l'interface
  const i = c.input || {}; let a = i;
  if (c.name === 'Bash') a = { command: i.command, timeout: i.timeout && Math.ceil(i.timeout / 1000) };
  else if (c.name === 'Write') a = { path: i.file_path, content: i.content };
  else if (c.name === 'Edit') a = { path: i.file_path, old: i.old_string, new: i.new_string };
  else if (c.name === 'Read') a = { path: i.file_path };
  return { id: c.id, type: 'function', function: { name: NAMES[c.name] || c.name.replace(/^mcp__ba__/, ''), arguments: JSON.stringify(a) } };
}
const text = c => typeof c === 'string' ? c : Array.isArray(c) ? c.map(b => b && (b.text || (b.type === 'image' ? '[image]' : ''))).join('\n') : '';

// fichiers de configuration de la conversation : réglages + hook, skills (réécrits à chaque tour pour suivre les mises à jour)
function setup(id) {
  const home = path.join(store.ws(id), '.home'), cdir = path.join(home, '.claude');
  fs.mkdirSync(path.join(store.ws(id), 'tmp'), { recursive: true, mode: 0o777 });
  fs.mkdirSync(cdir, { recursive: true, mode: 0o777 });
  fs.writeFileSync(path.join(cdir, 'settings.json'), JSON.stringify({ includeCoAuthoredBy: false, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node /opt/cc/lib/stop-hook.js', timeout: 30 }] }] } }));
  for (const d of [home, cdir]) try { fs.chmodSync(d, 0o777); } catch (_) {}
}

// outils BusinessAgent donnés à Claude en plus de ses outils natifs
// Claude Code a ses propres outils de fichiers, web, skills et sous-agents
const BA_TOOLS = () => tools.DEFS.map(d => d.function).filter(f => !['bash', 'view_image', 'web_search', 'web_fetch', 'task', 'skill_list', 'skill_read', 'plan_'].includes(f.name)).map(f => ({ name: f.name, description: f.description, inputSchema: f.parameters }));

// pont vers les outils de l'application, depuis le conteneur
async function bridge(name, hostTool) {
  const port = 19900 + Math.floor(Math.random() * 1000);
  const br = spawn('docker', ['exec', '-i', name, 'node', '/opt/cc/lib/host-bridge.js', String(port)], { stdio: ['pipe', 'pipe', 'ignore'] });
  br.stdin.on('error', () => {});
  await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('pont des outils injoignable')), 15000); let b = '';
    br.stdout.on('data', d => { b += d; let i; while ((i = b.indexOf('\n')) >= 0) { const l = b.slice(0, i); b = b.slice(i + 1); let m; try { m = JSON.parse(l); } catch (_) { continue; }
      if (m.ready) { clearTimeout(t); res(); continue; }
      hostTool(m.name, m.args).catch(e => ({ output: 'Erreur : ' + e.message, error: true })).then(r => br.stdin.write(JSON.stringify({ n: m.n, output: r.output, error: r.error }) + '\n')); } });
    br.on('exit', () => rej(new Error('pont des outils arrêté'))); });
  const server = { command: 'node', args: ['/opt/cc/lib/ba-mcp.js'], env: { BA_PORT: String(port), BA_TOOLS: JSON.stringify(BA_TOOLS()) } };
  return { server, close: () => { try { br.stdin.end(); br.kill(); } catch (_) {} } };
}
// la bibliothèque de skills, vue par Claude Code (créé dans le conteneur, jamais depuis l'hôte)
const linkSkills = (id, home) => sandbox.run(id, `mkdir -p ${home}/.claude /workspace/tmp && rm -rf ${home}/.claude/skills && ln -s /shared/skills ${home}/.claude/skills`);

// vrai Claude (abonnement) dans le même bac à sable ; le serveur, les apps et les VM passent par l'application
const workdir = conv => conv.project && require('./projects').exists(conv.project) ? '/projects/' + conv.project : '/workspace';

async function runClaude({ id, conv, user, msgs, run: rn, emit, token, history, hostTool }) {
  if (!token) throw new Error('Claude n\'est pas connecté sur le serveur.');
  sandbox.pin(id, false); await sandbox.ensure(id); sandbox.pin(id, true);
  const name = 'bsbx-' + id; let br;
  try {
    br = await bridge(name, hostTool);
    const sys = fs.readFileSync(path.join(__dirname, 'prompt.md'), 'utf8').replace('{{date}}', new Date().toISOString().slice(0, 10)).replaceAll('{{apps_url}}', process.env.APPS_URL || 'http://127.0.0.1:3031') + fs.readFileSync(path.join(LIB, 'prompt-claude.md'), 'utf8') + memory.prompt() + require('./servermap').prompt() + (conv.project ? require('./projects').prompt(conv.project) : '') + (conv.long ? require('./longrun').RULES : '');
    await linkSkills(id, '/workspace/.claude-home');
    const env = { HOME: '/workspace/.claude-home', DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', MCP_TOOL_TIMEOUT: '1300000' };
    const args = ['exec', '-i', '-e', 'CLAUDE_CODE_OAUTH_TOKEN']; // nom seul : la valeur n'apparaît pas dans la liste des processus
    for (const [k, v] of Object.entries(env)) args.push('-e', k + '=' + v);
    args.push('-w', workdir(conv), name, '/opt/cc/claude', '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--dangerously-skip-permissions',
      '--disallowedTools', 'CronCreate,CronDelete,CronList,EnterWorktree,ExitWorktree,ScheduleWakeup' + (rn.muse ? ',Bash,Write,Edit,MultiEdit,NotebookEdit,WebFetch,WebSearch,Task,Agent' : ''), '--settings', JSON.stringify({ includeCoAuthoredBy: false }),
      '--mcp-config', JSON.stringify({ mcpServers: { ba: br.server } }), '--strict-mcp-config', '--append-system-prompt', sys);
    if (conv.claude_session) args.push('--resume', conv.claude_session);
    let prompt = (user.content || '') + (user.attachments || []).map(a => `\n[fichier joint : ${a}]`).join('');
    if (history) prompt = '[Ce qui s\'est passé dans cette conversation avec un autre modèle depuis ton dernier tour. C\'est du contexte, pas une demande.]\n' + history + '\n[Fin du contexte]\n\n' + prompt;
    const r = await stream({ id, conv, msgs, rn, emit, name, args, prompt, field: 'claude_session', opts: { env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: token } } });
    const m = store.meta(id); if (m) { m.claude_ts = Date.now(); store.saveMeta(id, m); }
    return r;
  } finally { sandbox.pin(id, false); if (br) br.close(); }
}

async function run({ id, conv, user, msgs, run: rn, emit, podUrl, key, ctx, hostTool }) {
  sandbox.pin(id, false); await sandbox.ensure(id); setup(id); await linkSkills(id, '/workspace/.home'); sandbox.pin(id, true);
  const name = 'bsbx-' + id, port = 18900 + Math.floor(Math.random() * 1000), ctxTok = +(process.env.CC_CTX || 0) || ctx() || +(process.env.CTX || 65536);
  const think = conv.thinking === false ? '0' : 'auto';
  // 1. proxy dans le conteneur : la clé du pod arrive par l'entrée standard, jamais dans l'environnement
  const px = spawn('docker', ['exec', '-i', name, 'node', '/opt/cc/lib/proxy.js', podUrl(), '12000', String(port), think], { stdio: ['pipe', 'pipe', 'pipe'] });
  let pxErr = ''; px.stderr.on('data', d => { pxErr = (pxErr + d).slice(-1500); if (process.env.CC_DEBUG) console.error('[cc-proxy]', String(d).slice(0, 900)); });
  px.stdin.write(key + '\n');
  await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('proxy du mode Claude Code injoignable : ' + pxErr)), 15000); px.stdout.on('data', d => { if (String(d).includes('ready')) { clearTimeout(t); res(); } }); px.on('exit', () => rej(new Error('proxy arrêté : ' + pxErr))); });
  // 2. Claude Code
  const sys = fs.readFileSync(path.join(LIB, 'prompt-cc.md'), 'utf8').replace('{{date}}', new Date().toISOString().slice(0, 10)).replaceAll('{{apps_url}}', process.env.APPS_URL || 'http://127.0.0.1:3031') + memory.prompt() + require('./servermap').prompt() + (conv.project ? require('./projects').prompt(conv.project) : '') + (conv.long ? require('./longrun').RULES : '');
  const br = await bridge(name, hostTool);
  const env = { HOME: '/workspace/.home', ANTHROPIC_BASE_URL: 'http://127.0.0.1:' + port, ANTHROPIC_AUTH_TOKEN: 'local', ANTHROPIC_MODEL: MODEL, ANTHROPIC_DEFAULT_HAIKU_MODEL: MODEL, ANTHROPIC_DEFAULT_SONNET_MODEL: MODEL, ANTHROPIC_DEFAULT_OPUS_MODEL: MODEL,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', CLAUDE_CODE_DISABLE_BUNDLED_SKILLS: '1', CLAUDE_CODE_DISABLE_CRON: '1', MCP_TOOL_TIMEOUT: '1300000',
    CLAUDE_CODE_AUTO_COMPACT_WINDOW: String(ctxTok), CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '65' };
  const args = ['exec', '-i']; for (const [k, v] of Object.entries(env)) args.push('-e', k + '=' + v);
  args.push('-w', workdir(conv), name, '/opt/cc/claude', '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--dangerously-skip-permissions',
    '--disallowedTools', rn.muse ? DISALLOWED + ',Bash,Write,Edit,MultiEdit,WebFetch,WebSearch,Task,Agent' : DISALLOWED, '--mcp-config', JSON.stringify({ mcpServers: { ba: br.server } }), '--strict-mcp-config', '--append-system-prompt', sys);
  if (conv.cc_session) args.push('--resume', conv.cc_session);
  const prompt = (user.content || '') + (user.attachments || []).map(a => `\n[fichier joint : ${a}]`).join('');
  try { return await stream({ id, conv, msgs, rn, emit, name, args, prompt, field: 'cc_session', opts: {}, extra: () => pxErr }); }
  finally { sandbox.pin(id, false); br.close(); try { px.stdin.end(); px.kill(); } catch (_) {} }
}

async function stream({ id, conv, msgs, rn, emit, name, args, prompt, field, opts, extra = () => '' }) {
  const child = spawn('docker', args, { stdio: ['pipe', 'pipe', 'pipe'], ...opts });
  const kill = () => { try { child.kill('SIGKILL'); } catch (_) {} execFile('docker', ['exec', name, 'pkill', '-9', '-f', '/opt/cc/claude'], () => {}); };
  rn.abort.signal.addEventListener('abort', kill, { once: true });
  child.stdin.end(prompt);

  // 3. flux stream-json -> événements de l'interface + messages stockés
  let cur = null, pushed = true, buf = '', stderr = '', result = null, snap = tools.snapshot(id); const calls = new Map();
  const flush = () => { if (cur && !pushed) { pushed = true; if (cur.content.trim() || cur.tool_calls.length) { cur.ts = Date.now(); msgs.push(cur); store.saveMessages(id, msgs); } } };
  const begin = () => { flush(); cur = { role: 'assistant', content: '', reasoning: '', tool_calls: [], id: null }; pushed = false; emit({ type: 'assistant_start' }); };
  const handle = j => {
    if (j.parent_tool_use_id) return; // activité interne d'un sous-agent : seul son résultat compte
    if (j.type === 'system') {
      if (j.subtype === 'init' && j.session_id && conv[field] !== j.session_id) { conv[field] = j.session_id; const m = store.meta(id); if (m) { m[field] = j.session_id; store.saveMeta(id, m); } }
      if (j.subtype === 'compact_boundary') emit({ type: 'notice', t: 'Contexte compressé par Claude Code.' });
      return;
    }
    if (j.type === 'stream_event') {
      const e = j.event || {};
      if (e.type === 'message_start') begin();
      else if (e.type === 'content_block_delta' && cur) {
        if (e.delta?.type === 'text_delta') { cur.content += e.delta.text; emit({ type: 'delta', t: e.delta.text }); }
        else if (e.delta?.type === 'thinking_delta') { cur.reasoning += e.delta.thinking; emit({ type: 'reasoning', t: e.delta.thinking }); }
      }
      return;
    }
    if (j.type === 'assistant') {
      const m = j.message || {}; if (!cur || pushed) begin();
      if (cur.id && m.id && cur.id !== m.id) begin(); cur.id = m.id || cur.id;
      let changed = false;
      for (const b of m.content || []) {
        if (b.type === 'text' && !cur.content) { cur.content = b.text; emit({ type: 'delta', t: b.text }); }
        else if (b.type === 'thinking' && !cur.reasoning && b.thinking) { cur.reasoning = b.thinking; emit({ type: 'reasoning', t: b.thinking }); }
        else if (b.type === 'tool_use' && !calls.has(b.id)) { const c = mapCall(b); calls.set(b.id, c.function.name); cur.tool_calls.push(c); changed = true; }
      }
      if (changed) { emit({ type: 'tool_calls', calls: cur.tool_calls }); for (const c of cur.tool_calls) emit({ type: 'tool_start', id: c.id }); }
      return;
    }
    if (j.type === 'user') {
      for (const b of (j.message && j.message.content) || []) {
        if (!b || b.type !== 'tool_result' || !calls.has(b.tool_use_id)) continue;
        flush();
        const now = tools.snapshot(id), files = tools.changed(snap, now); snap = now;
        const out = tools.clip(text(b.content) || '(aucune sortie)');
        msgs.push({ role: 'tool', tool_call_id: b.tool_use_id, name: calls.get(b.tool_use_id), content: out, error: !!b.is_error, files, ts: Date.now() }); store.saveMessages(id, msgs);
        emit({ type: 'tool_result', id: b.tool_use_id, content: out.slice(0, 6000), error: !!b.is_error, files });
      }
      return;
    }
    if (j.type === 'result') result = j;
  };
  child.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!l) continue; try { handle(JSON.parse(l)); } catch (e) { if (!(e instanceof SyntaxError)) console.error('cc :', e.message); } } });
  child.stderr.on('data', d => { stderr = (stderr + d).slice(-1500); });
  const code = await new Promise(res => child.on('close', res));
  flush();
  if (rn.abort.signal.aborted) throw new Error('arrêté');
  if (!result) throw new Error('Claude Code s\'est arrêté sans résultat (code ' + code + ') ' + (stderr || extra()).slice(-400));
  if (result.is_error) { emit({ type: 'notice', t: '⚠ ' + String(result.result || result.subtype).slice(0, 400) }); return 'erreur'; }
  return 'terminé';
}
module.exports = { run, runClaude };
