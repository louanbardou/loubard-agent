// Boucle d'agent côté serveur : modèle (stream + appels d'outils) → outils → modèle… Reprise possible après reconnexion.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const store = require('./store'), tools = require('./tools'), root = require('./rootclient'), history = require('./history'), skills = require('./skills'), memory = require('./memory'), longrun = require('./longrun'), projects = require('./projects'), musedeliver = require('./musedeliver'), servermap = require('./servermap');
const later = new Map(); // relances différées des longues tâches
const cancelLater = id => { clearTimeout(later.get(id)); later.delete(id); };
const MAX_REPEAT = 3; // même appel avec le même résultat, ou même phrase : c'est une boucle
const MAX_STEPS = 1000, CTX_TOKENS = +(process.env.CTX || 65536);
const COMPACT_AT = 0.55; // part du contexte au-delà de laquelle l'historique est compressé
const compacting = new Set();
const SUMMARY_HEAD = '[Résumé automatique de la conversation précédente, compressée pour libérer du contexte. Les fichiers de /workspace et /shared sont intacts. Reprends le travail à partir de là, sans le refaire.]\n\n';
const degenerate = s => { if (s.length < 300) return 0; const t = s.slice(-1000); for (const L of [12, 20, 30, 60, 100, 160, 220]) if (t.length >= L * 4 && t.slice(-L * 4) === t.slice(-L).repeat(4)) return L; return 0; };
const nap = (ms, signal) => new Promise(res => { const t = setTimeout(res, ms); signal.addEventListener('abort', () => { clearTimeout(t); res(); }, { once: true }); });
const runs = new Map(); // convId -> { events, subs:Set, abort, active }

// Prompt système : le mode d'emploi de ce que le modèle peut faire (app/prompt.md, relu à chaque appel). Aucune règle de refus.
const system = () => fs.readFileSync(path.join(__dirname, 'prompt.md'), 'utf8').replace('{{date}}', new Date().toISOString().slice(0, 10)).replaceAll('{{apps_url}}', process.env.APPS_URL || 'http://127.0.0.1:3031') + skills.index() + memory.prompt() + servermap.prompt();

const emit = (run, ev) => { ev.i = run.events.length; run.events.push(ev); for (const s of run.subs) s(ev); };
const getRun = id => runs.get(id);
function subscribe(id, from, cb) {
  const r = runs.get(id); if (!r) return null;
  for (const ev of r.events.slice(from)) cb(ev);
  r.subs.add(cb); return () => r.subs.delete(cb);
}

// les arguments illisibles, et les très longs d'anciens appels, ne sont pas renvoyés au modèle
function compact(calls, old) {
  return calls.map(c => {
    let ok = true; try { JSON.parse(c.function.arguments || '{}'); } catch (_) { ok = false; }
    return ok && !(old && c.function.arguments.length > 1500) ? c : { ...c, function: { ...c.function, arguments: JSON.stringify({ omis: ok ? 'ancien contenu long' : 'appel incomplet' }) } };
  });
}

function forModel(msgs, ctx) {
  msgs = msgs.filter(m => !m.archived).map(m => m.role === 'notice' ? (m.summary ? { role: 'user', content: SUMMARY_HEAD + m.summary, convId: m.convId } : null) : m).filter(Boolean);
  // l'historique envoyé au modèle : sans les champs d'interface, anciens résultats d'outils compactés, images seulement pour le dernier tour
  const budget = (ctx || CTX_TOKENS) * 0.7 * 3.5; // caractères
  let size = msgs.reduce((n, m) => n + (typeof m.content === 'string' ? m.content.length : 400) + JSON.stringify(m.tool_calls || '').length, 0);
  const out = msgs.map(m => ({ ...m })); let lastUser = -1; out.forEach((m, i) => { if (m.role === 'user') lastUser = i; });
  for (let i = 0; i < out.length && size > budget; i++) {
    const m = out[i]; if (m.role === 'tool' && i < out.length - 6 && m.content.length > 400) { size -= m.content.length - 300; m.content = m.content.slice(0, 300) + '\n[… résultat ancien tronqué pour tenir dans le contexte]'; }
  }
  return out.map((m, i) => {
    const o = { role: m.role }; if (m.tool_call_id) o.tool_call_id = m.tool_call_id; if (m.tool_calls && m.tool_calls.length) o.tool_calls = compact(m.tool_calls, i < out.length - 6);
    let c = m.content;
    if (m.role === 'user') {
      const parts = []; let note = '';
      for (const a of m.attachments || []) {
        const isImg = /\.(png|jpe?g|gif|webp)$/i.test(a);
        if (isImg && i === lastUser) { try { const p = tools.safe(m.convId, a); const ext = path.extname(p).slice(1).toLowerCase().replace('jpg', 'jpeg'); parts.push({ type: 'image_url', image_url: { url: `data:image/${ext};base64,` + fs.readFileSync(p).toString('base64') } }); } catch (_) {} }
        note += `\n[fichier joint : ${a}]`;
      }
      c = parts.length ? [{ type: 'text', text: (m.content || '') + note }, ...parts] : (m.content || '') + note;
    }
    o.content = c == null ? '' : c; if (m.role === 'assistant' && o.content === '' && !o.tool_calls) o.content = ' ';
    return o;
  });
}

async function callModel(conv, msgs, run, podUrl, key, signal, ctx, thinkNow) {
  const think = conv.thinking !== false && thinkNow !== false; const ac = new AbortController(), sig = AbortSignal.any([signal, ac.signal]); let tick = 0;
  const body = { model: 'qwen3.8-27b', stream: true, messages: [{ role: 'system', content: system() }, ...forModel(msgs, ctx)], tools: tools.DEFS, tool_choice: 'auto',
    temperature: (think ? 1.0 : 0.7) + (run.hot ? 0.15 : 0), top_p: think ? 0.95 : 0.8, top_k: 20, presence_penalty: run.hot ? 1.6 : 1.0, max_tokens: 8192, chat_template_kwargs: { enable_thinking: think } };
  const r = await fetch(podUrl + '/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key }, body: JSON.stringify(body), signal: sig });
  if (!r.ok) { const t = await r.text().catch(() => ''); const e = new Error(`modèle injoignable (HTTP ${r.status}) ${t.slice(0, 200)}`); e.status = r.status; e.overflow = r.status === 400 && /context|exceed|too (long|large)|n_ctx|n_keep/i.test(t); throw e; }
  const msg = { role: 'assistant', content: '', reasoning: '', tool_calls: [] }; const tc = [];
  emit(run, { type: 'assistant_start' });
  const dec = new TextDecoder(); let buf = '';
  try { for await (const chunk of r.body) {
    buf += dec.decode(chunk, { stream: true }); let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith('data:') || line.includes('[DONE]')) continue;
      let d; try { const ch = JSON.parse(line.slice(5)).choices[0]; if (ch.finish_reason === 'length') msg.cut = true; d = ch.delta; } catch (_) { continue; } if (!d) continue;
      if (d.reasoning_content) { msg.reasoning += d.reasoning_content; emit(run, { type: 'reasoning', t: d.reasoning_content }); }
      if (d.content) { msg.content += d.content; emit(run, { type: 'delta', t: d.content }); }
      if ((d.reasoning_content || d.content) && ++tick % 15 === 0 && (degenerate(msg.reasoning) || degenerate(msg.content))) { msg.degenerate = true; ac.abort(); }
      for (const t of d.tool_calls || []) { const k = t.index ?? 0; tc[k] = tc[k] || { id: '', type: 'function', function: { name: '', arguments: '' } };
        if (t.id) tc[k].id = t.id; if (t.function?.name) tc[k].function.name += t.function.name; if (t.function?.arguments) tc[k].function.arguments += t.function.arguments; }
    }
  }
  } catch (e) { if (!msg.degenerate) throw e; }
  if (msg.degenerate) { msg.tool_calls = []; msg.content = ''; return msg; }
  msg.tool_calls = tc.filter(Boolean).map((t, i) => ({ ...t, id: t.id || 'call_' + Date.now().toString(36) + i }));
  msg.content = msg.content.replace(/<think>[\s\S]*?<\/think>/g, '');
  if (msg.tool_calls.length) emit(run, { type: 'tool_calls', calls: msg.tool_calls });
  return msg;
}


// rappel de la demande et du plan, ajouté (sans être stocké) au dernier message envoyé au modèle : il garde le cap sur les longues tâches
function reminder(id, msgs, toolCount) {
  const live = msgs.filter(m => !m.archived), ask = [...live].reverse().find(m => m.role === 'user' && !m.hidden) || [...msgs].reverse().find(m => m.role === 'user' && !m.hidden);
  const plan = (store.meta(id) || {}).plan; let t = '\n\n[RAPPEL — ne réponds pas à ce rappel, il vient du système.';
  if (ask) t += ' Demande de l\'utilisateur : « ' + clipMid(ask.content, 1200) + ' ».';
  if (plan && plan.steps?.length) t += '\nPlan : ' + plan.steps.map(x => (x.s === 'done' ? '[x] ' : x.s === 'doing' ? '[~] ' : '[ ] ') + x.t).join(' ; ') + (plan.done_when ? '\nFini quand : ' + plan.done_when : '') + '\nMets à jour le plan (outil plan) quand une étape est terminée.';
  else if (toolCount >= 3) t += '\nTu n\'as pas de plan : appelle l\'outil plan maintenant (étapes + critère de fin).';
  const mm = store.meta(id) || {}; return t + ']' + (mm.project ? projects.prompt(mm.project) : '') + (mm.long ? longrun.RULES : '');
}

// ---------- compression du contexte ----------
const len = m => typeof m.content === 'string' ? (m.summary ? m.summary.length : m.content.length) : 400;
const chars = ms => ms.reduce((n, m) => n + len(m) + JSON.stringify(m.tool_calls || '').length, 0);
const overhead = () => system().length + JSON.stringify(tools.DEFS).length;
const clipMid = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, Math.floor(n * 0.6)) + ' […] ' + s.slice(-Math.floor(n * 0.4)) : s; };

function transcript(head, cap) {
  const lines = head.map(m => {
    if (m.role === 'user') return 'UTILISATEUR : ' + clipMid(m.content, 3000) + (m.attachments?.length ? ' [fichiers joints : ' + m.attachments.join(', ') + ']' : '');
    if (m.role === 'assistant') return 'ASSISTANT : ' + clipMid(m.content, 2500) + (m.tool_calls || []).map(c => `\n  → ${c.function.name}(${clipMid(c.function.arguments, 400)})`).join('');
    if (m.role === 'tool') return '  ← résultat' + (m.error ? ' (erreur)' : '') + ' : ' + clipMid(m.content, 500);
    return '';
  }).filter(Boolean);
  let t = lines.join('\n');
  if (t.length > cap) t = t.slice(0, Math.floor(cap * 0.3)) + '\n[… milieu de l\'historique omis …]\n' + t.slice(-Math.floor(cap * 0.7));
  return t;
}

const SUMMARY_PROMPT = `Tu compresses l'historique d'une session de travail d'un agent pour qu'il puisse continuer sans rien perdre d'important. Écris un résumé dense, en français, avec ces rubriques :
1. Objectif et demandes de l'utilisateur (ses mots exacts quand ils comptent ; préférences et contraintes)
2. Décisions prises, et pourquoi
3. État actuel : ce qui est fait, ce qui est en cours, ce qui reste
4. Fichiers, dossiers, commandes, URL, noms, paramètres et nombres exacts à retenir (chemins complets)
5. Erreurs rencontrées et leur solution
6. Prochaines étapes
Garde les valeurs exactes (chemins, noms, nombres, courts extraits de code utiles). Supprime les sorties volumineuses et les détails sans suite. N'invente rien. Si un résumé précédent est fourni, fusionne-le avec la suite sans rien perdre.`;

async function summarize(head, ctx, podUrl, key, signal) {
  const cap = Math.floor((ctx || CTX_TOKENS) * 3.5 * 0.5);
  const prev = head.filter(m => m.role === 'notice' && m.summary).map(m => m.summary).slice(-1)[0] || '';
  const user = (prev ? 'RÉSUMÉ PRÉCÉDENT :\n' + prev + '\n\nSUITE DE LA SESSION :\n' : '') + transcript(head.filter(m => m.role !== 'notice'), Math.max(20000, cap - prev.length));
  const r = await fetch(podUrl + '/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key }, signal,
    body: JSON.stringify({ model: 'qwen3.8-27b', stream: false, messages: [{ role: 'system', content: SUMMARY_PROMPT }, { role: 'user', content: user }], max_tokens: 3500, temperature: 0.3, top_p: 0.9, chat_template_kwargs: { enable_thinking: false } }) });
  if (!r.ok) throw new Error('résumé impossible (HTTP ' + r.status + ')');
  const j = await r.json();
  return String(j.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
}

function fileList(id) {
  try { const root = fs.realpathSync(store.ws(id)); const fl = tools.walk(root, root).sort((a, b) => b.mtime - a.mtime).slice(0, 60);
    return fl.length ? '\n\nFichiers actuellement dans /workspace (chemins relatifs, les plus récents d\'abord) :\n' + fl.map(f => `- ${f.path} (${f.size} o)`).join('\n') : ''; } catch (_) { return ''; }
}

// remplace le début de l'historique par un résumé ; les anciens messages restent visibles dans l'interface mais ne sont plus envoyés au modèle
async function compactHistory(id, msgs, o, tailShare) {
  const ctx = o.ctx() || CTX_TOKENS, live = msgs.filter(m => !m.archived);
  const target = ctx * 3.5 * tailShare; let acc = 0, cut = live.length;
  for (let i = live.length - 1; i >= 0; i--) { acc += chars([live[i]]); if (acc > target) break; cut = i; }
  while (cut < live.length && live[cut].role === 'tool') cut++;
  if (cut >= live.length) { cut = live.length - 1; while (cut > 0 && live[cut].role === 'tool') cut--; }
  if (cut < 2) return null;
  const head = live.slice(0, cut), text = await summarize(head, ctx, o.podUrl(), o.key, o.signal);
  if (text.length < 80) return null;
  const note = { role: 'notice', summary: text + fileList(id), content: `Contexte compressé : ${head.filter(m => m.role !== 'notice').length} messages résumés, les fichiers sont conservés.`, ts: Date.now() };
  head.forEach(m => { m.archived = true; });
  msgs.splice(msgs.indexOf(live[cut]), 0, note);
  store.saveMessages(id, msgs); return note;
}
async function compactNow(id, o) {
  if (runs.get(id)?.active || compacting.has(id)) throw new Error('une réponse est en cours');
  compacting.add(id);
  try { return !!(await compactHistory(id, store.messages(id), { ...o, signal: AbortSignal.timeout(240000) }, 0.1)); } finally { compacting.delete(id); }
}

// ---------- /btw : question annexe, répondue en parallèle sans toucher à la conversation ----------
// Claude : sur le serveur, sans aucun outil (lecture seule), en parallèle du travail en cours
function btwClaude(prompt, token, onText, signal) {
  return new Promise((res, rej) => {
    const c = require('child_process').spawn(process.env.CLAUDE_BIN || '/usr/local/bin/claude', ['-p', '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--output-format', 'stream-json', '--verbose', '--include-partial-messages'],
      { cwd: require('os').tmpdir(), env: { PATH: process.env.PATH, HOME: process.env.HOME, CLAUDE_CODE_OAUTH_TOKEN: token, DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1' }, timeout: 180000, signal });
    let buf = '', said = false, result = '';
    c.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); let j; try { j = JSON.parse(l); } catch (_) { continue; }
      const e = j.type === 'stream_event' && j.event; if (e && e.type === 'content_block_delta' && e.delta?.type === 'text_delta') { said = true; onText(e.delta.text); }
      if (j.type === 'result') result = String(j.result || ''); } });
    c.on('error', rej); c.stdin.on('error', () => {}); c.stdin.end(prompt);
    c.on('close', code => { if (!said && result) onText(result); if (code === 0 || said) res(); else rej(new Error('Claude n\'a pas répondu' + (result ? ' : ' + result.slice(0, 200) : ''))); });
  });
}
async function btw(id, text, { podUrl, key, engine, claudeToken }, onText, signal) {
  const msgs = store.messages(id).map(m => ({ ...m, convId: id }));
  const last = msgs[msgs.length - 1];
  if (last && last.role === 'assistant' && last.tool_calls?.length) for (const c of last.tool_calls) if (!msgs.some(m => m.tool_call_id === c.id)) msgs.push({ role: 'tool', tool_call_id: c.id, name: c.function.name, content: '(en cours d\'exécution)', convId: id });
  const run = runs.get(id); let now = '';
  if (run?.active) {
    let i = run.events.length - 1; while (i >= 0 && run.events[i].type !== 'assistant_start') i--;
    const part = run.events.slice(i + 1), said = part.filter(e => e.type === 'delta').map(e => e.t).join('').trim();
    const calls = part.filter(e => e.type === 'tool_calls').flatMap(e => e.calls).map(c => `${c.function.name} ${clipMid(c.function.arguments, 200)}`);
    now = 'Le travail principal est en cours et continue sans toi.' + (said ? ' Début de ta réponse en cours : « ' + clipMid(said, 1200) + ' »' : '') + (calls.length ? ' Action en cours : ' + calls.join(' ; ') : '');
  } else now = 'Aucun travail principal en cours.';
  const q = `[/btw — question annexe de l'utilisateur. ${now} Réponds brièvement et directement, sans outils, en t'appuyant sur la conversation ci-dessus. Cette question et ta réponse ne feront pas partie de la conversation principale. Tu ne peux rien exécuter ni modifier ici : si le message demande de faire quelque chose, dis-le en une phrase et propose le bouton « à la suite ».]\n\n${text}`;
  if (engine === 'claude') {
    if (!claudeToken) throw new Error('Claude n\'est pas connecté sur le serveur.');
    return btwClaude('Tu réponds à une question annexe sur la conversation ci-dessous. Dans le même langage que la question.\n\n<conversation>\n' + transcript(msgs.filter(m => !m.hidden), 40000) + '\n</conversation>\n\n' + q, claudeToken, onText, signal);
  }
  const body = { model: 'qwen3.8-27b', stream: true, messages: [{ role: 'system', content: system() }, ...forModel(msgs, undefined), { role: 'user', content: q }], tools: tools.DEFS, tool_choice: 'none',
    temperature: 0.7, top_p: 0.8, top_k: 20, max_tokens: 2048, chat_template_kwargs: { enable_thinking: false } };
  const r = await fetch(podUrl() + '/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key }, body: JSON.stringify(body), signal });
  if (!r.ok) throw new Error(`modèle injoignable (HTTP ${r.status})`);
  const dec = new TextDecoder(); let buf = '', inThink = false;
  for await (const chunk of r.body) {
    buf += dec.decode(chunk, { stream: true }); let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith('data:') || line.includes('[DONE]')) continue;
      let d; try { d = JSON.parse(line.slice(5)).choices[0].delta; } catch (_) { continue; }
      if (d && d.content) onText(d.content);
    }
  }
}

// ---------- contrôleur de fin : l'agent s'arrête-t-il trop tôt ? ----------
const JUDGE_PROMPT = `Tu es un contrôleur. Un utilisateur a confié une tâche à un agent autonome, qui vient de rendre la main. Dis si l'agent s'arrête TROP TÔT. Réponds UNIQUEMENT par un JSON : {"fini": true|false, "raison": "..."}.
fini=false si l'agent : annonce ou propose un plan sans l'exécuter ; rend un résultat partiel ou « un début » ; demande une permission, une confirmation ou un choix pour une étape de routine qu'il peut décider seul ; abandonne après une erreur sans avoir essayé une autre approche ; déclare avoir fini sans avoir produit ou vérifié ce qui était demandé.
fini=true si : la demande est réellement accomplie et le résultat est livré et expliqué ; OU il lui manque une information que seul l'utilisateur peut fournir (question vraiment bloquante) ; OU il n'y avait qu'une question ou une conversation, sans tâche à exécuter.
« raison » : une phrase, ce qui reste à faire (vide si fini).`;
async function judge(msgs, podUrl, key, signal) {
  try {
    const r = await fetch(podUrl + '/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key }, signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
      body: JSON.stringify({ model: 'qwen3.8-27b', stream: false, messages: [{ role: 'system', content: JUDGE_PROMPT }, { role: 'user', content: transcript(msgs.filter(m => m.role !== 'notice'), 14000) }], max_tokens: 200, temperature: 0, chat_template_kwargs: { enable_thinking: false } }) });
    if (!r.ok) return { fini: true };
    const c = String((await r.json()).choices?.[0]?.message?.content || ''), m = /\{[\s\S]*\}/.exec(c);
    const j = m ? JSON.parse(m[0]) : null; return j && j.fini === false ? { fini: false, raison: String(j.raison || '').slice(0, 300) } : { fini: true };
  } catch (_) { return { fini: true }; }
}

// host_exec : rien ne s'exécute sur le serveur sans un clic de l'utilisateur sur la commande exacte
const waiting = new Map(); // jeton -> { convId, resolve }
function approve(convId, token, ok) { const w = waiting.get(token); if (!w || w.convId !== convId) return false; w.resolve(ok); return true; }
// l'utilisateur vient de cocher « Accès root » : les demandes en attente de cette conversation passent en root
function rootOn(convId) { for (const w of [...waiting.values()]) if (w.convId === convId) w.resolve('root'); }
function askApproval(run, convId, call, command, reason) {
  const token = crypto.randomBytes(16).toString('hex');
  return new Promise(resolve => {
    const done = ok => { if (!waiting.delete(token)) return; clearTimeout(timer); run.abort.signal.removeEventListener('abort', no); emit(run, { type: 'approval_done', token, ok }); resolve(ok); };
    const no = () => done(false), timer = setTimeout(no, 10 * 60e3);
    waiting.set(token, { convId, resolve: done }); run.abort.signal.addEventListener('abort', no, { once: true });
    emit(run, { type: 'approval', token, id: call.id, command, reason });
  });
}
async function serverRun(id, command, as, signal) {
  const r = await root.run(id, command, as, signal);
  if (r.status !== 200) return { output: 'Exécution refusée : ' + (r.error || r.status), error: true, files: [] };
  return { output: tools.clip(r.out || '') + (r.code ? `\n[code de sortie ${r.code}]` : ''), error: false, files: [] };
}

// sous-agent de la boucle maison : mêmes outils (mêmes portes pour le serveur), contexte vierge
async function subagent(id, prompt, signal, run, o) {
  const msgs = [{ role: 'system', content: system() + '\n\nTu es un sous-agent : fais la sous-tâche jusqu\'au bout, puis rends un compte rendu complet et court.' }, { role: 'user', content: String(prompt || '') }];
  for (let step = 0; step < 40; step++) {
    const r = await fetch(o.podUrl() + '/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + o.key }, signal,
      body: JSON.stringify({ model: 'qwen3.8-27b', stream: false, messages: msgs, tools: tools.DEFS.filter(d => d.function.name !== 'task'), tool_choice: 'auto', temperature: 0.7, top_p: 0.8, top_k: 20, max_tokens: 8192, chat_template_kwargs: { enable_thinking: false } }) });
    if (!r.ok) throw new Error('sous-agent : modèle injoignable (HTTP ' + r.status + ')');
    const m = (await r.json()).choices[0].message, calls = m.tool_calls || [];
    msgs.push({ role: 'assistant', content: m.content || ' ', ...(calls.length ? { tool_calls: calls } : {}) });
    if (!calls.length) return { output: tools.clip(String(m.content || '(vide)')), error: false, files: [] };
    for (const c of calls) { if (signal.aborted) throw new Error('arrêté'); const x = await runTool(id, c, signal, run, o); msgs.push({ role: 'tool', tool_call_id: c.id, content: x.output || '(aucune sortie)' }); }
  }
  return { output: 'Le sous-agent a atteint sa limite d\'étapes.', error: true, files: [] };
}

const CUT = 'Ta réponse a été coupée à la limite de longueur : l\'appel est incomplet et n\'a pas été exécuté. Ne le refais pas en une fois. Écris en plusieurs morceaux de moins de 150 lignes (write_file pour le premier, puis bash avec cat >> pour la suite).';
async function runTool(id, call, signal, run, o) {
  let args; try { args = call.function.arguments ? JSON.parse(call.function.arguments) : {}; } catch (e) { return { output: 'Arguments JSON invalides : ' + e.message + '. Réessaie avec un JSON valide.', error: true, files: [] }; }
  if (run?.muse && !musedeliver.allows(call.function.name, args)) return { output: musedeliver.REFUS, error: true, files: [] };
  if (call.function.name === 'host_exec') {
    const command = String(args.command || '');
    if (!command.trim() || command.length > 4000) return { output: 'commande vide ou trop longue (4000 caractères max)', error: true, files: [] };
    if (await root.isOn(id)) return serverRun(id, command, 'root', signal); // case cochée : pas de validation
    const ok = await askApproval(run, id, call, command, String(args.reason || '').slice(0, 300));
    if (ok === 'root') return serverRun(id, command, 'root', signal);
    if (!ok) return { output: 'Refusé par l\'utilisateur (ou sans réponse). Ne réessaie pas la même commande ; demande-lui ce qu\'il préfère.', error: true, files: [] };
    return serverRun(id, command, 'user', signal);
  }
  if (call.function.name === 'app_workspace' || call.function.name === 'app_deploy') {
    const su = require('./selfupdate');
    if (!su.enabled()) return { output: 'L\'auto-modification n\'est pas encore activée sur le serveur.', error: true, files: [] };
    try {
      if (call.function.name === 'app_workspace') return { ...su.refresh(args.discard === true), files: [] };
      const c = su.prepare(); // figé AVANT l'accord : ce qui est approuvé est ce qui sera déployé
      if (!await root.isOn(id) && !await askApproval(run, id, call, c.summary, String(args.note || '').slice(0, 300))) { su.discard(c); return { output: 'Mise en ligne refusée par l\'utilisateur (ou sans réponse). Ne réessaie pas sans qu\'il le demande.', error: true, files: [] }; }
      su.submit(c, id, args.note);
      return { output: `Mise en ligne demandée (${c.files.join(', ')}). Elle se fera après la fin de ta réponse ; le résultat apparaîtra dans la conversation. Termine maintenant ta réponse. Secours : ${process.env.PUBLIC_URL || ''}/businessagent-secours`, files: [] };
    } catch (e) { return { output: 'Erreur : ' + e.message, error: true, files: [] }; }
  }
  if (call.function.name === 'task') {
    if (!o) return { output: 'sous-agent indisponible ici', error: true, files: [] };
    const b = tools.snapshot(id);
    try { const r = await subagent(id, args.prompt, signal, run, o); return { ...r, files: tools.changed(b, tools.snapshot(id)) }; }
    catch (e) { return { output: 'Erreur : ' + e.message, error: true, files: [] }; }
  }
  const before = tools.snapshot(id);
  try { const r = await tools.exec(id, call.function.name, args, signal); return { ...r, files: tools.changed(before, tools.snapshot(id)) }; }
  catch (e) { return { output: 'Erreur : ' + (e.message || e), error: true, files: tools.changed(before, tools.snapshot(id)) }; }
}

function start(id, text, attachments, { podUrl, key, ctx, claudeToken, hidden, muse }) {
  if (runs.get(id)?.active || compacting.has(id)) throw new Error('déjà en cours');
  const conv = store.meta(id), msgs = store.messages(id);
  cancelLater(id);
  if (muse) conv.museTurn = true; else delete conv.museTurn; // gardé si le serveur redémarre pendant ce tour
  if (conv.long && !conv.longState && !muse) { // un message ajouté pendant la longue tâche la complète, sans effacer le plan
    conv.longState = longrun.begin(); if (!hidden) delete conv.plan; }
  const lastM = msgs[msgs.length - 1]; // un tour interrompu (redémarrage…) peut laisser des appels d'outils sans résultat
  if (lastM && lastM.role === 'assistant' && lastM.tool_calls?.length) for (const c of lastM.tool_calls) if (!msgs.some(m => m.tool_call_id === c.id)) msgs.push({ role: 'tool', tool_call_id: c.id, name: c.function.name, content: '(interrompu)', error: true, files: [] });
  const user = { role: 'user', content: text, attachments: attachments || [], ts: Date.now(), ...(hidden ? { hidden: true } : {}) }; msgs.push(user);
  conv.running = true; store.saveMeta(id, conv);
  if (!hidden && conv.title === 'Nouvelle conversation' && text) { conv.title = text.replace(/\s+/g, ' ').slice(0, 60); store.saveMeta(id, conv); }
  store.saveMessages(id, msgs);
  const run = { events: [], subs: new Set(), abort: new AbortController(), active: true, muse: !!muse, since: user.ts }; runs.set(id, run);
  (async () => {
    const seen = new Map(); let looping = false, warns = 0, finish = 0, toolCount = 0, verified = false, degen = 0, thinkNext = true, errSigs = [], result = 'terminé', empty = 0, cuts = 0, announced = 0;
    const again = k => { const n = (seen.get(k) || 0) + 1; seen.set(k, n); return n >= MAX_REPEAT; };
    const nudge = t => { msgs.push({ role: 'user', hidden: true, content: t, ts: Date.now() }); store.saveMessages(id, msgs); };
    const opts = () => ({ podUrl, key, ctx, signal: run.abort.signal });
    const room = () => chars(msgs.filter(m => !m.archived)) + overhead() > (ctx() || CTX_TOKENS) * 3.5 * COMPACT_AT;
    const squeeze = async share => {
      emit(run, { type: 'notice', t: 'Contexte presque plein : compression de l\'historique…' });
      try { const n = await compactHistory(id, msgs, opts(), share); if (n) { emit(run, { type: 'notice', t: n.content }); return true; } } catch (e) { if (run.abort.signal.aborted) throw e; console.error('compression :', e.message); }
      emit(run, { type: 'notice', t: 'Compression impossible, je continue avec l\'historique tronqué.' }); return false;
    };
    try {
      // même porte pour les deux moteurs : host_exec demande l'accord, sauf case « Accès root » cochée
      const hostTool = (name, args) => runTool(id, { id: 'ba_' + Date.now().toString(36), type: 'function', function: { name, arguments: JSON.stringify(args) } }, run.abort.signal, run);
      if (conv.engine === 'claude') {
        const before = msgs.slice(0, msgs.indexOf(user)).filter(m => !m.hidden && (m.ts || 0) > (conv.claude_ts || 0));
        const summary = !conv.claude_ts ? before.filter(m => m.summary).map(m => m.summary).slice(-1)[0] : '';
        const history = before.length ? (summary ? summary + '\n' : '') + transcript(before.filter(m => m.role !== 'notice' && !m.archived), 40000) : '';
        result = await require('./cc').runClaude({ id, conv, user, msgs, run, emit: ev => emit(run, ev), token: claudeToken(), history, hostTool });
        emit(run, { type: 'done' }); return;
      }
      if (conv.engine === 'cc') { // mode test : le harnais de Claude Code mène la tâche
        result = await require('./cc').run({ id, conv, user, msgs, run, emit: ev => emit(run, ev), podUrl, key, ctx, hostTool });
        emit(run, { type: 'done' }); return;
      }
      for (let step = 0; step < MAX_STEPS; step++) {
        if (room()) await squeeze(0.2);
        let a, forced = false;
        for (let attempt = 0; ; attempt++) {
          try {
            const view = msgs.map(m => ({ ...m, convId: id })), lm = view[view.length - 1];
            if (lm && typeof lm.content === 'string' && !lm.archived) lm.content += reminder(id, msgs, toolCount);
            a = await callModel(conv, view, run, podUrl(), key, run.abort.signal, ctx(), thinkNext); break; }
          catch (e) {
            if (run.abort.signal.aborted) throw e;
            if (e.overflow && !forced) { forced = true; if (await squeeze(0.08)) continue; }
            if ((e.status && e.status < 500) || attempt >= 3) throw e; // 4xx : inutile de réessayer
            emit(run, { type: 'notice', t: `Le modèle a été interrompu (${String(e.message || e).slice(0, 80)}), nouvelle tentative ${attempt + 1}/3…` });
            await nap(3000 * (attempt + 1), run.abort.signal);
          }
        }
        if (a.degenerate) { // la génération tournait en boucle sur elle-même : on la jette et on repart avec plus de variété
          if (++degen > 5) throw new Error('le modèle radote en boucle malgré les relances');
          run.hot = true; thinkNext = false; emit(run, { type: 'notice', t: 'Le modèle tournait en rond : je relance autrement…' });
          nudge('Ta génération précédente tournait en boucle (répétition) et a été coupée. Recommence autrement : réponds plus court, prends une autre approche, et passe à l\'action avec un outil.'); continue;
        }
        a.ts = Date.now(); const said = (a.content || '').trim();
        if (said || a.tool_calls.length) msgs.push(a);
        store.saveMessages(id, msgs);
        if (!a.tool_calls.length) {
          // pas d'appel d'outil : la plupart du temps c'est fini, mais pas si la réponse a été coupée, est vide, ou annonce une action
          if (a.cut && cuts++ < 8) { nudge('Ta réponse a été coupée par la limite de longueur. Continue exactement là où tu t\'es arrêté, sans reprendre depuis le début.'); continue; }
          if (!said && empty++ < 2) { nudge('Ta réponse était vide. Continue la tâche : fais l\'action suivante, ou donne ta réponse finale.'); continue; }
          if (said && /[:：…]$/.test(said) && announced++ < 2) { nudge('Tu viens d\'annoncer une action sans l\'exécuter. Exécute-la maintenant avec l\'outil approprié (ou, si tout est fini, donne la réponse finale).'); continue; }
          if (!verified && toolCount >= 5) { verified = true; thinkNext = true; nudge('Avant de conclure : vérifie ton livrable (ouvre-le, teste-le, regarde le rendu) et confirme que chaque point de la demande et chaque étape du plan est fait. Si quelque chose manque ou est faux, corrige-le maintenant ; si tout est bon, redonne seulement un court résumé final.'); continue; }
          if (finish < 10) { // le modèle croit avoir fini : un contrôleur vérifie qu'il ne s'arrête pas trop tôt
            const v = await judge(msgs.slice(Math.max(0, msgs.indexOf(user))), podUrl(), key, run.abort.signal);
            if (!v.fini) { finish++; emit(run, { type: 'notice', t: 'Le travail n\'est pas terminé, je continue…' }); nudge('Tu n\'as pas fini : ' + (v.raison || 'le résultat demandé n\'est pas livré') + '. Continue jusqu\'au résultat final, sans demander de confirmation pour les étapes de routine.'); continue; }
          }
          break;
        }
        if (said.length > 40 && again('dit:' + said)) looping = true;
        const early = new Map(); // les sous-agents demandés ensemble partent ensemble (4 au plus)
        const subs = a.tool_calls.filter(c => c.function.name === 'task');
        for (let i = 0; subs.length > 1 && i < subs.length; i += 4) await Promise.all(subs.slice(i, i + 4).map(async c => { emit(run, { type: 'tool_start', id: c.id }); early.set(c.id, await runTool(id, c, run.abort.signal, run, { podUrl, key })); }));
        for (const call of a.tool_calls) {
          if (run.abort.signal.aborted) throw new Error('arrêté');
          if (!early.has(call.id)) emit(run, { type: 'tool_start', id: call.id });
          let r = early.get(call.id) || await runTool(id, call, run.abort.signal, run, { podUrl, key });
          if (a.cut && r.error) r = { output: CUT, error: true, files: [] };
          const t = { role: 'tool', tool_call_id: call.id, name: call.function.name, content: r.output || '(aucune sortie)', error: !!r.error, files: r.files, ts: Date.now() };
          toolCount++; if (t.error) { const sg = call.function.name + ':' + t.content.slice(0, 150); errSigs.push(sg); if (errSigs.slice(-8).filter(x => x === sg).length >= 3) looping = true; }
          if (again(call.function.name + ' ' + call.function.arguments + ' ' + t.content)) looping = true;
          msgs.push(t); emit(run, { type: 'tool_result', id: call.id, content: t.content.slice(0, 6000), error: t.error, files: t.files });
          if (r.images) {
            msgs.push({ role: 'user', hidden: true, content: 'Image demandée par view_image (voir pièce jointe)', attachments: [JSON.parse(call.function.arguments).path] }); }
          store.saveMessages(id, msgs);
        }
        thinkNext = looping || a.tool_calls.some(c => { const m = [...msgs].reverse().find(x => x.tool_call_id === c.id); return m && m.error; }); // réflexion courte tant que tout va bien, longue après une erreur
        if (looping) {
          if (warns++ < 3) { looping = false; seen.clear(); run.hot = true; thinkNext = true; nudge('Tu répètes la même action ou la même erreur. Stop. Relis le plan et la demande, dis en une phrase pourquoi ça échoue, puis prends une approche RADICALEMENT différente (autre outil, autre méthode, étape plus petite).'); emit(run, { type: 'notice', t: 'La même action revenait : je demande au modèle de changer d\'approche.' }); }
          else { result = 'arrêté : boucle détectée'; emit(run, { type: 'notice', t: 'Boucle détectée : la même action revenait malgré l\'avertissement, j\'ai arrêté. Reformule la demande, de préférence dans une nouvelle conversation.' }); break; }
        }
        if (step === MAX_STEPS - 1) { result = 'limite d\'étapes atteinte'; emit(run, { type: 'notice', t: `Limite de ${MAX_STEPS} étapes atteinte, tape « continue » pour poursuivre.` }); }
      }
      emit(run, { type: 'done' });
    } catch (e) {
      const aborted = run.abort.signal.aborted;
      result = aborted ? 'arrêté par l\'utilisateur' : 'erreur';
      emit(run, { type: aborted ? 'stopped' : 'error', error: aborted ? 'Arrêté.' : String(e.message || e) });
      // un tour d'assistant interrompu pendant un appel d'outil laisserait l'historique incohérent : on complète
      const last = msgs[msgs.length - 1];
      if (last && last.role === 'assistant' && last.tool_calls?.length) for (const c of last.tool_calls) if (!msgs.some(m => m.tool_call_id === c.id)) msgs.push({ role: 'tool', tool_call_id: c.id, name: c.function.name, content: '(interrompu)', error: true, files: [] });
      store.saveMessages(id, msgs);
    } finally {
      try { history.record(id, msgs, Math.max(0, msgs.indexOf(user)), result); } catch (e) { console.error('journal :', e.message); }
      run.active = false; const mm = store.meta(id); if (mm) { mm.running = false; store.saveMeta(id, mm); }
      if (mm && mm.long && !mm.queue?.length && !run.muse) {
        try {
          const n = longrun.next(id, msgs.slice(Math.max(0, msgs.indexOf(user))), result);
          if (n.note) { msgs.push({ role: 'notice', content: n.note, ts: Date.now() }); store.saveMessages(id, msgs); }
          if (n.prompt) {
            const go = () => { later.delete(id); try { if (store.exists(id)) start(id, n.prompt, [], { podUrl, key, ctx, claudeToken, hidden: true }); } catch (e) { console.error('longue tâche :', e.message); } };
            if (n.delay) later.set(id, setTimeout(go, n.delay)); else go();
          }
        } catch (e) { console.error('longue tâche :', e.message); }
        return;
      }
      // messages envoyés pendant la réponse : ils partent maintenant, avec le modèle choisi en dernier
      if (mm && mm.queue?.length && result !== 'erreur' && result !== 'arrêté par l\'utilisateur') {
        try { const q = takeQueue(id); start(id, q.text, q.attachments, { podUrl, key, ctx, claudeToken }); } catch (e) { console.error('file d\'attente :', e.message); }
      }
    }
  })();
  return run;
}
function enqueue(id, text, attachments) { const m = store.meta(id); m.queue = [...(m.queue || []), { text, attachments }].slice(-20); store.saveMeta(id, m); return m.queue.length; }
function takeQueue(id) { const m = store.meta(id), q = m.queue || []; delete m.queue; store.saveMeta(id, m); return { text: q.map(x => x.text).filter(Boolean).join('\n\n'), attachments: q.flatMap(x => x.attachments || []).slice(0, 10) }; }
// après un redémarrage : les relances en attente sont reprogrammées
function rearm(id, o) { const m = store.meta(id); if (!m?.long || !m.longState?.nextAt || later.has(id)) return; later.set(id, setTimeout(() => { later.delete(id); try { start(id, 'Reprends la longue tâche là où elle en était (plan et /workspace/outputs/SUIVI.md).', [], { ...o, hidden: true }); } catch (e) { console.error(e.message); } }, Math.max(5000, m.longState.nextAt - Date.now()))); }
const waitingLater = id => later.has(id);
const stop = id => { if (later.has(id)) { cancelLater(id); const m = store.meta(id); delete m.longState; store.saveMeta(id, m); return true; } const r = runs.get(id); if (r?.active) { r.abort.abort(); return true; } return false; };
const resume = (id, o) => start(id, 'Le serveur a redémarré pendant ta tâche. Reprends exactement où tu en étais et va jusqu\'au résultat final.', [], { ...o, hidden: true, muse: !!store.meta(id).museTurn });
module.exports = { rearm, waitingLater, enqueue, takeQueue, start, resume, stop, compactNow, btw, subscribe, getRun, approve, rootOn };
