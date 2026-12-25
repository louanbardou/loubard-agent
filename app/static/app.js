(() => {
const B = '/businessagent', $ = s => document.querySelector(s);
const S = { queue: [], parts: [], pinned: true, more: false, convs: [], id: null, msgs: [], active: false, evCount: 0, ctl: null, att: [], open: new Set(), running: new Set(), cache: new WeakMap(), btw: [] };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
async function api(p, o) { const r = await fetch(B + p, { credentials: 'same-origin', ...o }); if (r.status === 401 && !p.startsWith('/api/login')) { gate(false); throw new Error('auth'); } return r; }
const J = async (p, o) => (await api(p, o)).json();
const post = (p, b) => api(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b || {}) });
const size = n => n < 1024 ? n + ' o' : n < 1048576 ? (n / 1024).toFixed(0) + ' Ko' : (n / 1048576).toFixed(1) + ' Mo';
const icon = n => ({ pdf: '📕', png: '🖼️', jpg: '🖼️', jpeg: '🖼️', gif: '🖼️', webp: '🖼️', docx: '📘', xlsx: '📗', csv: '📊', zip: '🗜️', py: '🐍', html: '🌐', md: '📝', txt: '📄', json: '🧾', mp3: '🎧', mp4: '🎞️' }[(n.split('.').pop() || '').toLowerCase()] || '📄');

// ---------- dialogues dans la page (les prompt()/confirm() natifs sont bloqués dans certains navigateurs) ----------
function dlg(msg, { input = null, ok = 'OK', cancel = 'Annuler', danger = false } = {}) {
  return new Promise(res => { const o = document.createElement('div'); o.className = 'modal';
    o.innerHTML = `<div class="mb"><p></p>${input ? `<input class="mi" placeholder="${esc(input)}" autocomplete="off">` : ''}<div class="mr">${cancel ? `<button class="ghost c">${esc(cancel)}</button>` : ''}<button class="${danger ? 'ghost danger' : 'primary'} o">${esc(ok)}</button></div></div>`;
    o.querySelector('p').textContent = msg; document.body.appendChild(o); const i = o.querySelector('.mi'); (i || o.querySelector('.o')).focus();
    const done = v => { o.remove(); res(v); }; o.querySelector('.o').onclick = () => done(i ? i.value : true); const c = o.querySelector('.c'); if (c) c.onclick = () => done(null);
    o.addEventListener('keydown', e => { if (e.key === 'Enter') done(i ? i.value : true); if (e.key === 'Escape') done(null); }); o.onclick = e => { if (e.target === o) done(null); }; });
}
function toast(m, bad) { const t = document.createElement('div'); t.className = 'toast' + (bad ? ' bad' : ''); t.textContent = m; document.body.appendChild(t); setTimeout(() => t.remove(), 6000); }
window.addEventListener('error', e => toast('Erreur : ' + e.message, true)); window.addEventListener('unhandledrejection', e => { if (e.reason && e.reason.message !== 'auth') toast('Erreur : ' + (e.reason && e.reason.message || e.reason), true); });

// ---------- connexion ----------
function gate(on) { $('#login').classList.toggle('hide', on); $('#app').classList.toggle('hide', !on); if (on) boot(); }
$('#lf').onsubmit = async e => { e.preventDefault(); const r = await post('/api/login', { password: $('#pw').value }); if (r.ok) { $('#pw').value = ''; $('#le').textContent = ''; gate(true); } else $('#le').textContent = (await r.json()).error; };
$('#out').onclick = async () => { await post('/api/logout'); gate(false); };

// ---------- pod ----------
let podT; async function pollPod() { clearTimeout(podT); try { const s = await J('/api/status'); const m = { none: ['Aucun pod', ''], RUNNING: [s.health ? 'Prêt' : 'Démarrage…', s.health ? 'ok' : 'warn'], PROVISIONING: ['Provisionnement', 'warn'], STARTING: ['Démarrage', 'warn'], EXITED: ['Arrêté', ''], TERMINATED: ['Supprimé', ''], error: ['Erreur', ''] }[s.state] || [s.state, ''];
  $('#st').textContent = m[0]; $('#dot').className = 'dot ' + m[1]; $('#det').textContent = s.state === 'none' ? '' : [s.gpu, s.cost != null ? s.cost + ' $/h' : ''].filter(Boolean).join(' · ');
  const live = ['RUNNING', 'STARTING', 'PROVISIONING'].includes(s.state); if (s.profile) { if (S.curProf !== s.profile && PROFS.some(x => x.id === s.profile)) { $('#prof').value = s.profile; $('#prof').dispatchEvent(new Event('change')); S.curProf = s.profile; } } { const pp = PROFS.find(x => x.id === S.curProf); $('#model').textContent = live && pp ? pp.label.split(' — ')[1] || pp.label : 'Qwen3.8-27B'; } $('#bst').disabled = live; $('#bsp').disabled = !live && s.state !== 'EXITED'; } catch (_) { return; } podT = setTimeout(pollPod, 6000); }
const logBox = t => { const l = $('#log'); l.classList.remove('hide'); l.textContent = t; l.scrollTop = 1e9; };
const fmtP = x => String(x).replace('.', ',');
const LVL = { LOW: 'limitée', MEDIUM: 'correcte', HIGH: 'bonne' };
const AUTO = '<option value="">Auto — meilleur rapport vitesse/prix (repli automatique)</option>';
function gpuReset() { $('#gpu').innerHTML = AUTO; $('#gnote').textContent = 'Auto : le meilleur rapport vitesse/prix parmi les GPU dispos qui ont assez de mémoire. Clique « GPU dispos » pour voir la liste et choisir toi-même.'; }
$('#bav').onclick = async () => { const btn = $('#bav'); btn.disabled = true; $('#gnote').textContent = 'Recherche des GPU disponibles…';
  try { const d = await J('/api/available?profile=' + encodeURIComponent($('#prof').value)); if (d.error) throw new Error(d.error);
    if (!d.rows.length) { gpuReset(); $('#gnote').textContent = d.note || ('Aucun GPU de ≥ ' + d.need + ' Go disponible maintenant. Réessaie dans une minute.'); return; }
    $('#gpu').innerHTML = AUTO + d.rows.map(r => `<option value="${esc(r.id)}">${esc(r.label || (r.name + ' · ' + r.memory + ' Go · ' + fmtP(r.price) + ' $/h' + (r.bw ? ' · ~' + r.bw + ' Go/s' : '') + ' · ' + (LVL[r.availability] || r.availability)))}</option>`).join('');
    $('#gpu').selectedIndex = 0; const t = new Date(d.updated).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }); const nm = id => (d.rows.find(r => r.id === id) || {}).name || id;
    if (d.note) { $('#gnote').textContent = d.note + ' Auto essaiera : ' + d.auto.map(nm).join(' → ') + '.'; return; }
    $('#gnote').textContent = d.rows.length + ' GPU disponibles (≥ ' + d.need + ' Go) à ' + t + ', classés par rapport vitesse/prix. Auto essaiera : ' + d.auto.map(nm).join(' → ') + '. (Vitesse = bande passante mémoire constructeur, estimation.)';
  } catch (e) { gpuReset(); $('#gnote').textContent = '⚠ ' + (e.message || e); } finally { btn.disabled = false; } };
$('#prof').addEventListener('change', () => { gpuReset(); }); gpuReset();
$('#bst').onclick = async () => { const pr = PROFS.find(x => x.id === $('#prof').value); if (!pr) return toast('Profils non chargés, recharge la page.', true);
  const gsel = $('#gpu'), gtxt = gsel.value ? gsel.options[gsel.selectedIndex].text : 'Auto — meilleur rapport vitesse/prix disponible (repli automatique)'; const c = await dlg('Démarrer « ' + pr.label + ' » ?\nMachine : ' + gtxt + '\n' + pr.note + '\n' + 'Facturé à la seconde ; arrêt automatique après 15 min d\'inactivité.' + '\nTape OUI pour confirmer.', { input: 'OUI', ok: 'Démarrer' }); if (c !== 'OUI') return;
  logBox('Demande de démarrage…'); const r = await post('/api/pod/start', { confirm: c, profile: $('#prof').value, gpu: $('#gpu').value }); const j = await r.json(); if (!r.ok) { logBox('✗ ' + j.error); return toast(j.error, true); }
  S.curProf = $('#prof').value; try { localStorage.setItem('ul_prof', $('#prof').value); } catch (_) {}
  const t = setInterval(async () => { const x = await J('/api/pod/log'); logBox(x.text || 'Démarrage en cours…'); if (!x.busy) clearInterval(t); pollPod(); }, 3000); };
$('#bsp').onclick = async () => { if (!await dlg('Arrêter et supprimer le pod ?', { ok: 'Arrêter', danger: true })) return; logBox((await J('/api/pod/stop', { method: 'POST' })).text); pollPod(); };

// ---------- profils (modèle / GPU) ----------
let PROFS = [];
async function loadProfiles() { try { const d = await J('/api/profiles'); PROFS = d.profiles; const sel = $('#prof'); sel.innerHTML = PROFS.map(p => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join('');
  let v = ''; try { v = localStorage.getItem('ul_prof') || ''; } catch (_) {} sel.value = PROFS.some(p => p.id === v) ? v : d.default; if (d.current && PROFS.some(p => p.id === d.current)) sel.value = d.current; S.curProf = d.current; showNote(); } catch (_) {} }
function showNote() { const p = PROFS.find(x => x.id === $('#prof').value); $('#pnote').textContent = p ? p.note : ''; }
$('#prof').onchange = () => { showNote(); try { localStorage.setItem('ul_prof', $('#prof').value); } catch (_) {} };

// ---------- historique : recherche + documents ----------
let srchT; $('#srch').oninput = () => { clearTimeout(srchT); srchT = setTimeout(loadConvs, 250); };
function tab(t) { for (const [k, b, el] of [['c', '#tc', '#convs'], ['d', '#td', '#docs'], ['s', '#ts', '#skillsl'], ['l', '#tl', '#linksl'], ['j', '#tj', '#journall'], ['p', '#tp', '#projl'], ['m', '#tm', '#vaultl']]) { $(b).classList.toggle('on', t === k); $(el).classList.toggle('hide', t !== k); } if (t === 'd') loadDocs(); if (t === 's') loadSkills(); if (t === 'l') loadLinks(); if (t === 'j') loadJournal(); if (t === 'p') { S.pview = null; loadProjects(); } if (t === 'm') { S.vdir = ''; loadVault(); } }
$('#tc').onclick = () => tab('c'); $('#td').onclick = () => tab('d'); $('#ts').onclick = () => tab('s'); $('#tl').onclick = () => tab('l'); $('#tj').onclick = () => tab('j'); $('#tp').onclick = () => tab('p'); $('#tm').onclick = () => tab('m');
// ---------- apps et VM ----------
const CONFIRM = { public: 'Rendre cette app visible par tout le monde, sans mot de passe ?', 'network-on': 'Donner à cette app un accès sortant à Internet ?', confirm: 'Mettre en ligne la nouvelle version de cette app publique ?', delete: 'Supprimer ? (les apps vont dans la corbeille du serveur ; le disque d\'une VM est effacé)' };
async function loadApps() { const el = $('#linksl'); let d; try { d = await J('/api/apps'); } catch (_) { return; }
  const btn = (k, n, a, label) => `<button class="ghost${a === 'delete' ? ' danger' : ''}" data-k="${k}" data-n="${esc(n)}" data-a="${a}">${label}</button>`;
  let h = `<div class="dgrp">Apps publiées</div>`;
  for (const a of d.apps) h += `<div class="dc"><div class="t"><b>${a.public ? '' : '🔒 '}${esc(a.title)}</b></div><span class="m">${esc(a.name)} · ${esc(a.status)} · ${a.public ? 'publique' : 'privée'}${a.pending ? ' · mise à jour en attente' : ''}${a.networkAsked ? ' · demande Internet' : ''}${a.network ? ' · Internet' : ''}</span><div class="a2">${a.published ? `<a class="ghost" target="_blank" rel="noopener" href="${esc(a.url)}">Ouvrir</a>` : ''}${a.pending ? btn('apps', a.name, 'confirm', 'Confirmer') : ''}${a.public ? btn('apps', a.name, 'private', 'Rendre privée') : btn('apps', a.name, 'public', 'Rendre publique')}${a.status === 'arrêtée' ? btn('apps', a.name, 'start', 'Démarrer') : a.published ? btn('apps', a.name, 'stop', 'Arrêter') : ''}${a.network ? btn('apps', a.name, 'network-off', 'Couper Internet') : a.networkAsked ? btn('apps', a.name, 'network-on', 'Autoriser Internet') : ''}${a.rollback ? btn('apps', a.name, 'rollback', 'Version précédente') : ''}${btn('apps', a.name, 'delete', 'Supprimer')}</div></div>`;
  if (!d.apps.length) h += '<div class="dgrp">Aucune app</div>';
  h += '<div class="dgrp">Machines virtuelles</div>' + (d.vmError ? `<div class="dgrp">${esc(d.vmError)}</div>` : d.vms.length ? '' : '<div class="dgrp">Aucune VM</div>');
  for (const v of d.vms) h += `<div class="dc"><div class="t"><b>${esc(v.name)}</b></div><span class="m">${esc(v.status)} · ${v.cpus} CPU · ${v.memGb} Go ${esc(v.ip)}</span><div class="a2">${v.status === 'Running' ? btn('vms', v.name, 'stop', 'Arrêter') : btn('vms', v.name, 'start', 'Démarrer')}${btn('vms', v.name, 'delete', 'Supprimer')}</div></div>`;
  el.innerHTML = '<button class="newbtn back">← Liens</button>' + h; el.querySelector('.back').onclick = loadLinks;
  el.querySelectorAll('button[data-a]').forEach(b => b.onclick = async () => { const { k, n, a } = b.dataset; if (CONFIRM[a] && !await dlg(CONFIRM[a] + '\n' + n, { ok: 'Oui', danger: a === 'delete' })) return; b.disabled = true; const r = await post(`/api/${k}/${n}/${a}`, {}); if (!r.ok) toast((await r.json()).error, true); loadApps(); }); }
// ---------- case « Accès root » (par conversation, sans mot de passe) ----------
const rootPaint = on => { $('#root').checked = on; }; // la case passe au rouge, sans bannière
async function rootCheck() { const id = S.id; let on = false; if (id) { try { on = (await J(`/api/convs/${id}/root`)).on; } catch (_) {} } if (id === S.id) rootPaint(on); }
async function setRoot(on) {
  if (!S.id) { const m = await J('/api/convs', { method: 'POST' }); S.id = m.id; loadConvs(); }
  const r = await post(`/api/convs/${S.id}/root`, { on }); if (!r.ok) toast((await r.json()).error, true); rootCheck();
}
$('#root').onchange = e => setRoot(e.target.checked);
// ---------- approbation des commandes sur le serveur ----------
function approvalBox(ev) { if (document.getElementById('ap-' + ev.token)) return; const d = document.createElement('div'); d.className = 'appr'; d.id = 'ap-' + ev.token;
  d.innerHTML = '<b>Commande à exécuter sur le serveur</b><div class="mut"></div><pre></pre><div class="row"><button class="ghost">Refuser</button><button class="ghost danger">Exécuter</button></div>';
  d.querySelector('.mut').textContent = ev.reason; d.querySelector('pre').textContent = ev.command.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  const conv = S.id; const send = async ok => { await post(`/api/convs/${conv}/approve`, { token: ev.token, ok }); d.remove(); };
  const [no, yes] = d.querySelectorAll('button'); no.onclick = () => send(false); yes.onclick = () => send(true);
  const sb = document.createElement('button'); sb.className = 'ghost'; sb.textContent = 'Cocher Accès root'; sb.onclick = () => setRoot(true); d.querySelector('.row').appendChild(sb);
  $('#appr').appendChild(d); }
const fileUrl = f => `${B}/api/convs/${f.conv}/file?path=${encodeURIComponent(f.path)}`;
async function loadDocs() { const q = $('#srch').value.trim(); const fl = await J('/api/documents?q=' + encodeURIComponent(q)); const el = $('#docs'); if (!fl.length) { el.innerHTML = `<div class="dgrp">${q ? 'Aucun résultat' : 'Aucun fichier pour le moment'}</div>`; return; }
  let last = '', h = '';
  for (const f of fl) { const day = new Date(f.mtime).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'long' }); if (day !== last) { h += `<div class="dgrp">${day}</div>`; last = day; }
    const n = f.path.split('/').pop(), u = fileUrl(f), pv = /\.(pdf|png|jpe?g|gif|webp|txt|md)$/i.test(n);
    h += `<div class="fl" title="${esc(f.path)}${f.snippet ? ' — ' + esc(f.snippet) : ''}"><a href="${u}${pv ? '&inline=1" target="_blank" rel="noopener"' : '" download'}>${icon(n)} <b>${esc(n)}</b></a><span class="mut" data-c="${f.conv || ''}">${esc(f.title)}</span></div>`; }
  el.innerHTML = h; el.querySelectorAll('.fl span').forEach(m => m.onclick = () => { if (m.dataset.c) { tab('c'); open(m.dataset.c); } }); }

// ---------- conversations ----------
async function loadConvs() { const q = $('#srch').value.trim(); if (!$('#docs').classList.contains('hide')) loadDocs(); if (!$('#linksl').classList.contains('hide')) loadLinks(); if (!$('#vaultl').classList.contains('hide')) loadVault(); S.convs = q.length >= 2 ? await J('/api/search?q=' + encodeURIComponent(q)) : await J('/api/convs'); const el = $('#convs'); el.innerHTML = '';
  for (const c of S.convs) { const d = document.createElement('div'); d.className = 'cv' + (c.id === S.id ? ' on' : ''); d.innerHTML = `<span>${esc(c.title)}${c.snippet && c.snippet !== c.title ? `<i class="snip">${esc(c.snippet)}</i>` : ''}</span>${c.active ? '<i class="live"></i>' : ''}<button class="x" title="Supprimer">×</button>`;
    d.onclick = () => open(c.id); d.querySelector('.x').onclick = async e => { e.stopPropagation(); if (!await dlg('Supprimer cette conversation et ses fichiers ?', { ok: 'Supprimer', danger: true })) return; await api('/api/convs/' + c.id, { method: 'DELETE' }); if (S.id === c.id) newChat(); loadConvs(); }; el.appendChild(d); }
  if (q.length >= 2) { // la recherche montre aussi les fichiers trouvés
    const fl = await J('/api/documents?q=' + encodeURIComponent(q)); if (q !== $('#srch').value.trim()) return;
    el.insertAdjacentHTML('beforeend', `<div class="dgrp">Fichiers (${fl.length})</div>` + fl.slice(0, 30).map(f => `<div class="dc"><div class="t"><span>${icon(f.path)}</span><a href="${fileUrl(f)}" download><b>${esc(f.path.split('/').pop())}</b></a></div><span class="mut">${esc(f.title)}</span>${f.snippet ? `<i class="snip">${esc(f.snippet)}</i>` : ''}</div>`).join(''));
  } }
function newChat() { openSeq++; S.loading = false; if (S.ctl) S.ctl.abort(); S.ctl = null; $('#appr').innerHTML = ''; S.id = null; rootCheck(); S.msgs = []; S.btw = []; S.active = false; S.queue = []; paintQueue(); setBusy(false); S.att = []; $('#long').checked = false; setEngine(lastEngine()); $('#title').textContent = 'Loubard Agent'; renderChips(); render(); loadConvs(); closeSide(); $('#q').focus(); }
$('#new').onclick = newChat;
// Un seul chat ouvert et un seul flux à la fois : tout ce qui arrive en retard (autre chat, double appel) est jeté.
let openSeq = 0;
// messages déjà là avant la réponse en cours : le flux rejoue le reste (sinon les mots s'affichent en double)
const before = d => d.active && d.since ? d.messages.filter(m => !(m.ts > d.since)) : d.messages;
const convTitle = d => (d.meta.project ? d.meta.project + ' / ' : '') + d.meta.title;
async function open(id, keep) {
  const seq = ++openSeq; if (S.ctl) S.ctl.abort(); S.ctl = null;
  if (id !== S.id) { // bascule immédiate, sans attendre le réseau
    S.id = id; S.loading = true; S.msgs = []; S.btw = btwOf(id); S.active = false; S.queue = []; paintQueue(); setBusy(false); S.att = []; renderChips(); $('#appr').innerHTML = ''; rootPaint(false);
    $('#title').textContent = (S.convs.find(c => c.id === id) || {}).title || '…'; render(true);
  }
  if (!keep) closeSide();
  let d; try { d = await J('/api/convs/' + id); } catch (e) { if (seq === openSeq) { S.loading = false; toast('Chat injoignable, réessaie.', true); } return; }
  if (seq !== openSeq) return;
  S.loading = false; rootCheck(); S.msgs = before(d); S.btw = btwOf(id); S.active = d.active; S.queue = d.queue; paintQueue(); setBusy(d.active || d.waiting); $('#title').textContent = convTitle(d); $('#think').checked = d.meta.thinking !== false; $('#cc').checked = d.meta.engine === 'cc'; $('#long').checked = !!d.meta.long; setEngine(d.meta.engine || lastEngine());
  if (!(keep && d.active)) render(!keep);
  loadConvs(); if (d.active) attach(id, 0);
}

// ---------- flux d'événements ----------
function apply(ev) {
  S.lastEv = Date.now();
  const last = S.msgs[S.msgs.length - 1];
  switch (ev.type) {
    case 'assistant_start': S.msgs.push({ role: 'assistant', content: '', reasoning: '', tool_calls: [] }); break;
    case 'reasoning': if (last) last.reasoning += ev.t; break;
    case 'delta': if (last) last.content += ev.t; break;
    case 'tool_calls': if (last) last.tool_calls = ev.calls; break;
    case 'tool_start': S.running.add(ev.id); break;
    case 'approval': approvalBox(ev); break;
    case 'approval_done': document.getElementById('ap-' + ev.token)?.remove(); break;
    case 'tool_result': S.running.delete(ev.id); S.msgs.push({ role: 'tool', tool_call_id: ev.id, content: ev.content, error: ev.error, files: ev.files }); break;
    case 'notice': S.msgs.push({ role: 'notice', content: ev.t }); break;
    case 'error': S.msgs.push({ role: 'notice', content: '⚠ ' + ev.error, error: true }); break;
    case 'stopped': S.msgs.push({ role: 'notice', content: 'Arrêté.' }); break;
  }
  if (['done', 'error', 'stopped'].includes(ev.type)) { S.active = false; S.running.clear(); setBusy(false); loadConvs(); }
}
async function attach(id, from) {
  if (S.ctl) S.ctl.abort(); // jamais deux flux sur le même message
  const ctl = S.ctl = new AbortController(), mine = () => S.ctl === ctl && S.id === id; setBusy(true); $('#appr').innerHTML = '';
  try {
    const r = await api(`/api/convs/${id}/stream?from=${from}`, { signal: ctl.signal }); const rd = r.body.getReader(), dec = new TextDecoder(); let buf = '';
    for (;;) { const { done, value } = await rd.read(); if (!mine()) return; if (done) break; buf += dec.decode(value, { stream: true }); let i;
      while ((i = buf.indexOf('\n\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 2); if (!l.startsWith('data:')) continue; const ev = JSON.parse(l.slice(5)); if (ev.type === 'idle') { S.active = false; setBusy(false); } else apply(ev); sched(); } }
  } catch (e) { if (!mine()) return; if (e.name !== 'AbortError' && e.message !== 'auth') { S.msgs.push({ role: 'notice', content: '⚠ connexion perdue : ' + e.message, error: true }); } }
  if (!mine()) return;
  S.active = false; const d = await J('/api/convs/' + id).catch(() => null); if (!mine()) return;
  if (d) { S.msgs = before(d); $('#title').textContent = convTitle(d); S.queue = d.queue; paintQueue(); if (d.active) { S.active = true; setBusy(true); return attach(id, 0); } setBusy(d.waiting); } else setBusy(false);
  render(); loadConvs();
}
function setBusy(b) { $('#stop').classList.toggle('hide', !b); $('#later').classList.toggle('hide', !(b && S.active)); $('#q').placeholder = b && S.active ? 'Question à côté…' : 'Message…';if (!b) S.busy = 0; else if (!S.busy) { const u = [...S.msgs].reverse().find(m => m.role === 'user' && !m.hidden); S.busy = (S.active && u && u.ts) || Date.now(); S.lastEv = Date.now(); } paintBusy(); }
// ---------- petit compagnon animé : ce qu'il fait, depuis quand, et si plus rien n'arrive ----------
const ACTS = [[/^bash$|^Bash$/, 'exécute une commande'], [/host_exec/, 'agit sur le serveur'], [/web_search|WebSearch/, 'cherche sur le web'], [/web_fetch|WebFetch/, 'lit une page web'], [/vault|memory/, 'consulte la mémoire'], [/muse/, 'échange avec Muse'], [/read|Read|Glob|Grep|list_files|view_image/, 'lit des fichiers'], [/write|edit|Write|Edit/, 'écrit un fichier'], [/task|Task|Agent/, 'fait travailler un sous-agent'], [/plan|TodoWrite/, 'met à jour son plan'], [/pdf/, 'fabrique un PDF'], [/history|search/, 'fouille l\'historique'], [/app|vm/, 'gère une app']];
function paintBusy() { const el = $('#busy'); if (!el) return; el.classList.toggle('hide', !S.busy); if (!S.busy) return;
  const m = [...S.msgs].reverse().find(x => x.role === 'assistant' || x.role === 'user'); let act = 'démarre';
  if (!S.active) act = 'attend la prochaine relance';
  else if (m && m.role === 'assistant') { const c = [...(m.tool_calls || [])].reverse().find(c => S.running.has(c.id));
    if (c) { const n = c.function.name.replace(/^mcp__ba__/, ''); act = (ACTS.find(a => a[0].test(n)) || [0, 'utilise ' + n])[1]; const d = brief(n, c.function.arguments); if (d) act += ' : ' + d.slice(0, 60); }
    else if (m.tool_calls && m.tool_calls.length) act = 'analyse le résultat'; else act = m.content ? 'écrit' : 'réfléchit'; }
  const t = Math.round((Date.now() - S.busy) / 1000), quiet = Math.round((Date.now() - (S.lastEv || Date.now())) / 1000), mute = S.active && quiet >= 20;
  $('#act').textContent = act; $('#dur').textContent = (t < 60 ? t + ' s' : Math.floor(t / 60) + ' min ' + (t % 60) + ' s') + (mute ? ' · aucun signe depuis ' + quiet + ' s' : ''); el.classList.toggle('mute', mute); }
setInterval(() => { if (S.busy) paintBusy(); }, 1000);
function optPaint() { const b = $('#optb'); if (!b) return; const n = [$('#long').checked, S.engine !== 'claude' && $('#cc').checked, S.engine !== 'claude' && !$('#think').checked].filter(Boolean).length; b.textContent = n ? 'Options · ' + n : 'Options'; b.classList.toggle('on', !!n); }
$('#optb').onclick = () => { const h = $('#optp').classList.toggle('hide'); $('#optb').setAttribute('aria-expanded', !h); };
$('#optp').addEventListener('change', optPaint);

// ---------- projets ----------
async function loadProjects() { const el = $('#projl'); if (S.pview) return showProject(S.pview); const l = await J('/api/projects'); el.innerHTML = '';
  const add = document.createElement('button'); add.className = 'newbtn'; add.textContent = '+ Nouveau projet'; el.appendChild(add);
  add.onclick = async () => { const typed = await dlg('Nom du nouveau projet (lettres, chiffres, - et _)', { input: 'mon-projet', ok: 'Créer' }); if (!typed || !typed.trim()) return; const n = typed.trim().replace(/\s+/g, '-'); const r = await post('/api/projects', { name: n }); if (!r.ok) return toast((await r.json()).error, true); S.pview = n; showProject(S.pview); };
  for (const x of l) { const d = document.createElement('div'); d.className = 'fl'; d.innerHTML = `<a>📁 <b>${esc(x.name)}</b></a><span class="mut">${x.chats} chat(s)</span>`; d.onclick = () => { S.pview = x.name; showProject(x.name); }; el.appendChild(d); } }
async function showProject(n) { const r = await api('/api/projects/' + n); if (!r.ok) { S.pview = null; return loadProjects(); } const d = await r.json(), el = $('#projl');
  el.innerHTML = `<button class="newbtn back">← Tous les projets</button><div class="dgrp">${esc(n)}</div><button class="newbtn new">+ Nouveau chat dans ce projet</button><button class="newbtn ins">Instructions (CLAUDE.md)</button>` +
    (d.chats.length ? '<div class="dgrp">Chats</div>' + d.chats.map(c => `<div class="fl c" data-c="${c.id}"><a>${esc(c.title)}</a></div>`).join('') : '') +
    `<div class="dgrp">Fichiers (${d.files.length})</div>` + d.files.map(f => `<div class="fl"><a href="${B}/api/projects/${n}/file?path=${encodeURIComponent(f.path)}" download>${icon(f.path)} <b>${esc(f.path)}</b></a></div>`).join('');
  el.querySelector('.back').onclick = () => { S.pview = null; loadProjects(); };
  el.querySelector('.new').onclick = async () => { newChat(); const m = await J('/api/convs', { method: 'POST' }); S.id = m.id; await api('/api/convs/' + m.id, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project: n, engine: S.engine }) }); $('#title').textContent = n + ' / nouveau chat'; loadConvs(); };
  el.querySelectorAll('.fl.c').forEach(c => c.onclick = () => open(c.dataset.c));
  el.querySelector('.ins').onclick = () => { const o = document.createElement('div'); o.className = 'modal'; o.innerHTML = '<div class="mb sked"><b></b><textarea class="b"></textarea><div class="mr"><button class="ghost c">Fermer</button><button class="primary o">Enregistrer</button></div></div>';
    o.querySelector('b').textContent = n + ' / CLAUDE.md'; o.querySelector('.b').value = d.instructions; document.body.appendChild(o); o.querySelector('.c').onclick = () => o.remove();
    o.querySelector('.o').onclick = async () => { const r = await post('/api/projects/' + n, { instructions: o.querySelector('.b').value }); if (!r.ok) return toast('Enregistrement impossible', true); o.remove(); showProject(n); }; };
}

// ---------- mémoire en ligne (coffre Obsidian) ----------
const vrow = (label, sub, onclick) => { const d = document.createElement('div'); d.className = 'fl'; d.innerHTML = `<a>${label}</a><span class="mut">${esc(sub)}</span>`; d.onclick = onclick; return d; };
const vbtn = (label, onclick) => { const b = document.createElement('button'); b.className = 'newbtn'; b.textContent = label; b.onclick = onclick; return b; };
let vseq = 0;
async function loadVault() { const el = $('#vaultl'), q = $('#srch').value.trim(), n = ++vseq; let d;
  try { d = await J(q.length >= 2 ? '/api/vault/search?q=' + encodeURIComponent(q) : '/api/vault?folder=' + encodeURIComponent(S.vdir || '')); } catch (_) { return; } if (n !== vseq) return; el.innerHTML = '';
  if (d.error) { el.innerHTML = `<div class="dgrp">${esc(d.error)}</div>`; return; }
  if (Array.isArray(d)) { if (!d.length) el.innerHTML = '<div class="dgrp">Aucun résultat</div>'; for (const h of d) el.appendChild(vrow(`📝 <b>${esc(h.path.split('/').pop().replace(/\.md$/, ''))}</b>`, h.path.split('/').slice(0, -1).join('/'), () => openNote(h.path))); return; }
  const up = (S.vdir || '').split('/').slice(0, -1).join('/');
  if (S.vdir) { el.appendChild(vbtn('← ' + (up || 'Mémoire'), () => { S.vdir = up; loadVault(); })); el.insertAdjacentHTML('beforeend', `<div class="dgrp">${esc(S.vdir)}</div>`); }
  else { el.appendChild(vbtn('Obsidian sur iPhone', obsidianSetup)); el.appendChild(vbtn('Clés des agents', vaultKeys)); }
  el.appendChild(vbtn('+ Nouvelle note', async () => { const t = await dlg('Nom de la note' + (S.vdir ? ' dans ' + S.vdir : ''), { input: 'Idées', ok: 'Créer' }); if (!t || !t.trim()) return; openNote((S.vdir ? S.vdir + '/' : '') + t.trim().replace(/\.md$/, '') + '.md', true); }));
  for (const x of d.dirs) el.appendChild(vrow(`📁 <b>${esc(x.path.split('/').pop())}</b>`, x.count + ' note(s)', () => { S.vdir = x.path; loadVault(); }));
  for (const f of d.files) el.appendChild(vrow(`📝 ${esc(f.split('/').pop().replace(/\.md$/, ''))}`, '', () => openNote(f)));
}
async function openNote(path, isNew) {
  let text = ''; if (!isNew) { let off = 0; do { const r = await api('/api/vault/file?path=' + encodeURIComponent(path) + '&offset=' + off), j = await r.json(); if (!r.ok) return toast(j.error, true); text += j.text; off = j.next; } while (off); }
  const ro = path.startsWith('Voice/'), o = document.createElement('div'); o.className = 'modal';
  o.innerHTML = `<div class="mb sked"><b></b><textarea class="b"${ro ? ' readonly' : ''}></textarea><div class="mr"><button class="ghost c">Fermer</button>${ro ? '' : '<button class="primary o">Enregistrer</button>'}</div></div>`;
  o.querySelector('b').textContent = path + (ro ? ' · lecture seule' : ''); o.querySelector('.b').value = text; document.body.appendChild(o);
  o.querySelector('.c').onclick = () => o.remove();
  if (!ro) o.querySelector('.o').onclick = async () => { const r = await post('/api/vault/file', { path, text: o.querySelector('.b').value }); if (!r.ok) return toast((await r.json()).error, true); o.remove(); loadVault(); };
}
async function obsidianSetup() {
  const r = await api('/api/vault/obsidian'), j = await r.json(); if (!r.ok) return toast(j.error, true);
  const steps = 'Sur l\'iPhone :\n1. Installe Obsidian (App Store).\n2. « Create new vault », nom exact : Coffre (sans iCloud).\n3. Réglages > Community plugins > activer, puis installer et activer « Remotely Save ».\n4. Reviens ici, « Copier le lien », colle-le dans la barre d\'adresse de Safari et ouvre Obsidian.\n5. Dans Obsidian, touche l\'icône Remotely Save (flèches) pour la première synchro, et laisse l\'app ouverte.\n\nLe lien contient le mot de passe du coffre : ne le partage pas.';
  if (await dlg(steps, { ok: 'Copier le lien', cancel: 'Fermer' })) { try { await navigator.clipboard.writeText(j.uri); toast('Lien copié. Colle-le dans Safari.'); } catch (_) { toast('Copie impossible', true); } }
}
async function vaultKeys() {
  const d = await J('/api/vault/keys'), el = $('#vaultl'); ++vseq; el.innerHTML = ''; el.appendChild(vbtn('← Mémoire', loadVault));
  el.appendChild(vbtn('+ Nouvelle clé', async () => { const name = await dlg('Nom de l\'agent', { input: 'mon-agent', ok: 'Créer' }); if (!name || !name.trim()) return; const r = await post('/api/vault/keys', { name: name.trim() }), j = await r.json(); if (!r.ok) return toast(j.error, true);
    const t = `Serveur MCP (HTTP) : ${d.url}\nEn-tête : Authorization: Bearer ${j.token}`;
    if (await dlg('Clé créée. Elle n\'est montrée que maintenant. Elle ne voit encore aucun dossier : choisis-les ensuite.', { ok: 'Copier', cancel: 'Fermer' })) { try { await navigator.clipboard.writeText(t); toast('Copié.'); } catch (_) { await dlg(t, { ok: 'Fermer', cancel: null }); } } vaultKeys(); }));
  const allowed = (k, m) => k[m].includes('*') ? 'tout' : k[m].join(', ') || 'rien';
  for (const k of d.keys.filter(k => !k.revoked)) el.appendChild(vrow(`🔑 <b>${esc(k.name)}</b>`, 'lit : ' + allowed(k, 'read') + (k.lastSeen ? ' · vu ' + new Date(k.lastSeen).toLocaleDateString('fr-FR') : ''), () => editKey(k, d.folders)));
  if (d.log.length) el.insertAdjacentHTML('beforeend', '<div class="dgrp">Derniers accès</div>' + d.log.slice(0, 20).map(l => `<div class="fl"><a>${l.ok ? '' : '⛔ '}${esc(l.who)} · ${esc(l.action)} ${esc(l.target)}</a><span class="mut">${new Date(l.ts).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span></div>`).join(''));
}
function editKey(k, folders) {
  const o = document.createElement('div'); o.className = 'modal'; const all = [...new Set([...folders, ...k.read.filter(x => x !== '*'), ...k.write.filter(x => x !== '*')])];
  const line = f => `<div class="vp" data-f="${esc(f)}"><span>${f === '*' ? '<b>Tout le coffre</b>' : esc(f)}</span><label><input type="checkbox" class="r"${k.read.includes(f) ? ' checked' : ''}> lire</label><label><input type="checkbox" class="w"${k.write.includes(f) ? ' checked' : ''}${f === 'Voice' ? ' disabled' : ''}> écrire</label></div>`;
  o.innerHTML = `<div class="mb sked"><b></b><div class="vps">${['*', ...all].map(line).join('')}</div><label class="vp"><span>Notes sensibles</span><input type="checkbox" class="s"${k.sensitive ? ' checked' : ''}></label><div class="mr"><button class="ghost danger x">Révoquer</button><span class="sp"></span><button class="ghost c">Fermer</button><button class="primary o">Enregistrer</button></div></div>`;
  o.querySelector('b').textContent = k.name; document.body.appendChild(o); o.querySelector('.c').onclick = () => o.remove();
  const picked = c => [...o.querySelectorAll('.vps .vp')].filter(x => x.querySelector(c).checked).map(x => x.dataset.f);
  o.querySelector('.o').onclick = async () => { const r = await post('/api/vault/keys/' + k.id, { read: picked('.r'), write: picked('.w'), sensitive: o.querySelector('.s').checked }); if (!r.ok) return toast((await r.json()).error, true); o.remove(); vaultKeys(); };
  o.querySelector('.x').onclick = async () => { if (!await dlg('Révoquer la clé « ' + k.name + ' » ?', { ok: 'Révoquer', danger: true })) return; await post('/api/vault/keys/' + k.id + '/revoke'); o.remove(); vaultKeys(); };
}

// ---------- journal ----------
async function loadJournal() { let d; try { d = await J('/api/journal'); } catch (_) { return; } const el = $('#journall'); el.innerHTML = '';
  const add = document.createElement('button'); add.className = 'newbtn'; add.textContent = "Aujourd'hui"; add.onclick = () => openDay(d.today); el.appendChild(add);
  for (const x of d.days) { const c = document.createElement('div'); c.className = 'sk'; c.innerHTML = `<b>${esc(new Date(x.date + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }))}</b><span class="mut">${esc(x.preview)}</span>`; c.onclick = () => openDay(x.date); el.appendChild(c); } }
async function openDay(date) {
  const { text } = await J('/api/journal/' + date); const o = document.createElement('div'); o.className = 'modal';
  o.innerHTML = `<div class="mb sked"><b></b><textarea class="b" placeholder="Mes notes…"></textarea><div class="mr"><button class="ghost g">Résumer la journée</button><span class="sp"></span><button class="ghost c">Fermer</button><button class="primary o">Enregistrer</button></div></div>`;
  const q = c => o.querySelector(c); q('b').textContent = date; q('.b').value = text || `# ${date}\n\n## Mes notes\n`; document.body.appendChild(o);
  const save = () => post('/api/journal/' + date, { text: q('.b').value });
  q('.c').onclick = () => { o.remove(); loadJournal(); };
  q('.o').onclick = async () => { if (!(await save()).ok) return toast('Enregistrement impossible', true); o.remove(); loadJournal(); };
  q('.g').onclick = async () => { const g = q('.g'); g.disabled = true; g.textContent = 'Écriture…'; if (q('.b').value !== text && q('.b').value.trim()) await save(); const r = await post(`/api/journal/${date}/generate`); const j = await r.json(); g.disabled = false; g.textContent = 'Résumer la journée'; if (!r.ok) return toast(j.error, true); q('.b').value = j.text; };
}

// ---------- tous les liens ----------
const openCats = new Set((() => { try { return JSON.parse(localStorage.getItem('ba_cats') || '["Mes apps"]'); } catch (_) { return ['Mes apps']; } })());
async function loadLinks() { let d, apps = []; try { d = await J('/api/links'); apps = (await J('/api/apps')).apps; } catch (_) { if (!d) return; } const q = $('#srch').value.trim().toLowerCase();
  const mine = apps.filter(a => a.published).map(a => ({ name: a.title, url: a.url, note: a.pending ? 'à confirmer' : '' }));
  const groups = [{ site: '', title: 'Mes apps', links: mine }, ...d.flatMap(s => s.groups.map(g => ({ site: s.site, ...g })))];
  let h = '', site = '';
  for (const g of groups) { const l = g.links.filter(x => /^https?:\/\//.test(x.url) && (!q || (x.name + ' ' + x.url + ' ' + x.note + ' ' + g.title).toLowerCase().includes(q))).sort((x, y) => x.name.localeCompare(y.name, 'fr', { sensitivity: 'base' }));
    if (!l.length && !(g.title === 'Mes apps' && !q)) continue; const key = g.site ? g.site + '/' + g.title : g.title;
    if (g.site !== site) { site = g.site; h += `<div class="site">${esc(site)}</div>`; }
    h += `<details class="cat" data-k="${esc(key)}"${q || openCats.has(key) ? ' open' : ''}><summary>${esc(g.title)}<span class="mut">${l.length}</span></summary>` +
      l.map(x => `<a class="lk${/hors ligne/.test(x.note) ? ' off' : ''}" target="_blank" rel="noopener" href="${esc(x.url)}"><b>${esc(x.name)}</b><span class="mut">${esc(x.url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''))}</span></a>`).join('') +
      (g.title === 'Mes apps' ? '<button class="newbtn manage">Gérer les apps et les VM</button>' : '') + '</details>'; }
  const el = $('#linksl'); el.innerHTML = h + '<button class="newbtn muse">Muse : tâches et accès</button>';
  for (const c of el.querySelectorAll('details.cat')) c.ontoggle = () => { if ($('#srch').value.trim()) return; c.open ? openCats.add(c.dataset.k) : openCats.delete(c.dataset.k); try { localStorage.setItem('ba_cats', JSON.stringify([...openCats])); } catch (_) {} };
  const m = el.querySelector('.manage'); if (m) m.onclick = loadApps;
  el.querySelector('.muse').onclick = showMuse; }
// boîte de réception Muse : un bouton apparaît quand il y a du nouveau
{ const b = document.createElement('button'); b.className = 'newbtn hide'; b.id = 'inbox'; $('#new').after(b); b.onclick = () => showMuse(); let seen = Date.now();
  const poll = async () => { if ($('#app').classList.contains('hide') || document.visibilityState !== 'visible') return; try { const d = await J('/api/muse/unread'); b.classList.toggle('hide', !d.unread); b.textContent = `Muse : ${d.unread} nouveau(x)`;
    if (d.ts > seen) { seen = d.ts; if (d.conv === S.id && !S.active) open(S.id, true); else loadConvs(); } } catch (_) {} };
  setInterval(poll, 20000); setTimeout(poll, 2000); }
async function showMuse() {
  const m = await J('/api/muse'); const t = m.instructions.replace('{{url}}', m.url).replace('{{key}}', m.key);
  const item = x => `<div class="ps"><b>${esc(x.from === 'muse' ? 'Message' : { pending: 'en attente', running: 'en cours', done: 'fait', failed: 'échec' }[x.status])}</b> · ${esc(x.title)}${x.from === 'muse' && x.details ? '<br><span class="mut">' + esc(x.details.slice(0, 600)) + '</span>' : ''}${x.result ? '<br><span class="mut">' + esc(x.result.slice(0, 600)) + '</span>' : ''}${x.conv ? `<br><a data-c="${esc(x.conv)}">Ouvrir le chat</a>` : ''}</div>`;
  const inbox = m.tasks.filter(x => x.from === 'muse' || x.result), sent = m.tasks.filter(x => x.from !== 'muse' && !x.result);
  const list = '<div><b>Boîte de réception</b></div>' + (inbox.map(item).join('') || '<div class="mut">Rien reçu.</div>') + (sent.length ? '<div><b>Confié à Muse</b></div>' + sent.map(item).join('') : '');
  post('/api/muse/read'); $('#inbox').classList.add('hide');
  const o = document.createElement('div'); o.className = 'modal'; o.innerHTML = `<div class="mb"><b>Muse</b><div class="mut">${m.seen ? 'Dernier passage : ' + new Date(m.seen.ts).toLocaleString('fr-FR') : 'Muse ne s\'est encore jamais connecté.'}</div><div style="max-height:55vh;overflow:auto">${list}</div><div class="mr"><button class="ghost c">Fermer</button><button class="primary o">Copier le texte pour Muse</button></div></div>`; document.body.appendChild(o);
  o.querySelectorAll('a[data-c]').forEach(a => a.onclick = () => { o.remove(); tab('c'); open(a.dataset.c); });
  o.querySelector('.c').onclick = () => o.remove(); o.querySelector('.o').onclick = async () => { try { await navigator.clipboard.writeText(t); toast('Copié. Colle-le dans Muse.'); o.remove(); } catch (_) { dlg(t, { ok: 'Fermer', cancel: null }); } };
}

// ---------- bibliothèque de skills ----------
async function loadSkills() { let l; try { l = await J('/api/skills'); } catch (_) { return; } const el = $('#skillsl'); el.innerHTML = '';
  const mem = document.createElement('button'); mem.className = 'newbtn'; mem.textContent = 'Mémoire commune'; mem.onclick = editMemory; el.appendChild(mem);
  const add = document.createElement('button'); add.className = 'newbtn'; add.textContent = '+ Nouveau skill'; add.onclick = () => editSkill(null); el.appendChild(add);
  for (const s of l) { const d = document.createElement('div'); d.className = 'sk'; d.innerHTML = `<b>${esc(s.name)}</b><span class="mut">${esc(s.description.slice(0, 120))}</span>`; d.onclick = () => editSkill(s.name); el.appendChild(d); } }
async function editMemory() {
  const { text } = await J('/api/memory'); const o = document.createElement('div'); o.className = 'modal';
  o.innerHTML = '<div class="mb sked"><b>Mémoire commune (Claude et RunPod)</b><textarea class="b" placeholder="- une chose à retenir par ligne"></textarea><div class="mr"><button class="ghost c">Fermer</button><button class="primary o">Enregistrer</button></div></div>';
  o.querySelector('.b').value = text; document.body.appendChild(o); o.querySelector('.c').onclick = () => o.remove();
  o.querySelector('.o').onclick = async () => { const r = await post('/api/memory', { text: o.querySelector('.b').value }); if (!r.ok) return toast('Enregistrement impossible', true); o.remove(); };
}
async function editSkill(name) {
  let s = { name: '', description: '', body: '' }; if (name) { const r = await api('/api/skills/' + name); if (!r.ok) return toast((await r.json()).error, true); s = await r.json(); }
  const o = document.createElement('div'); o.className = 'modal';
  o.innerHTML = `<div class="mb sked"><input class="mi n" placeholder="nom (a-z, 0-9, -)" autocapitalize="off" autocorrect="off"><input class="mi d" placeholder="Quand l'utiliser"><textarea class="b" placeholder="Mode d'emploi (Markdown)"></textarea><div class="mr">${name ? '<button class="ghost danger x">Supprimer</button><span class="sp"></span>' : ''}<button class="ghost c">Annuler</button><button class="primary o">Enregistrer</button></div></div>`;
  const q = c => o.querySelector(c); q('.n').value = s.name; q('.n').readOnly = !!name; q('.d').value = s.description; q('.b').value = s.body; document.body.appendChild(o);
  q('.c').onclick = () => o.remove();
  q('.o').onclick = async () => { const n = q('.n').value.trim(); const r = await post('/api/skills/' + encodeURIComponent(n), { description: q('.d').value, body: q('.b').value }); if (!r.ok) return toast((await r.json().catch(() => ({}))).error || 'nom invalide', true); o.remove(); loadSkills(); };
  if (name) q('.x').onclick = async () => { if (!await dlg('Supprimer le skill « ' + name + ' » ?', { ok: 'Supprimer', danger: true })) return; await api('/api/skills/' + name, { method: 'DELETE' }); o.remove(); loadSkills(); };
}

// ---------- choix du modèle : Claude ou le pod RunPod, à tout moment ----------
function setEngine(e, remember) { S.engine = e === 'claude' ? 'claude' : 'own';
  for (const b of document.querySelectorAll('#engine button')) b.classList.toggle('on', b.dataset.e === S.engine);
  $('#dock').classList.toggle('claude', S.engine === 'claude'); optPaint();
  if (remember) try { localStorage.setItem('ba_engine', S.engine); } catch (_) {} }
const lastEngine = () => { try { return localStorage.getItem('ba_engine') || 'claude'; } catch (_) { return 'claude'; } };
for (const b of document.querySelectorAll('#engine button')) b.onclick = () => setEngine(b.dataset.e, true);
setEngine(lastEngine());

// ---------- envoi ----------
// /btw question : réponse en parallèle, hors de la conversation principale (le travail en cours continue)
// les réponses à côté sont gardées sur le téléphone : elles restent quand on change de chat ou d'app
const btwMem = new Map();
function btwOf(id) { if (!btwMem.has(id)) { let l = []; try { l = JSON.parse(localStorage.getItem('ba_btw_' + id) || '[]'); } catch (_) {} btwMem.set(id, l.map(b => ({ ...b, live: false, a: b.done ? b.a : (b.a || '') + '\n⚠ réponse interrompue' }))); } return btwMem.get(id); }
const btwSave = id => { try { localStorage.setItem('ba_btw_' + id, JSON.stringify(btwOf(id).slice(-20))); } catch (_) {} };
const engineNow = () => S.engine === 'claude' ? 'claude' : $('#cc').checked ? 'cc' : 'own';
async function btw(question) {
  const id = S.id, b = { q: question, a: '', done: false, at: S.msgs.length, live: S.active }; const list = btwOf(id); list.push(b); S.btw = list; btwSave(id); render(true);
  try {
    const r = await api(`/api/convs/${id}/btw`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: question, engine: engineNow() }) });
    if (!r.ok) { b.a = '⚠ ' + ((await r.json().catch(() => ({}))).error || 'erreur'); }
    else { const rd = r.body.getReader(), dec = new TextDecoder(); for (;;) { const { done, value } = await rd.read(); if (done) break; b.a += dec.decode(value, { stream: true }); if (S.id === id) sched(); } }
  } catch (e) { if (e.message !== 'auth') b.a += '\n⚠ ' + e.message; }
  b.done = true; btwSave(id); if (S.id === id) render();
}
// « à la suite » : le message attend la fin de la réponse en cours
async function queueNext() {
  const q = $('#q'), text = q.value.trim(), att = S.att.map(a => a.path), id = S.id; if (!id || (!text && !att.length)) return;
  const r = await post(`/api/convs/${id}/send`, { text, attachments: att }); const j = await r.json();
  if (!r.ok) return toast(j.error, true);
  if (S.id !== id) return;
  q.value = ''; fit(); S.att = []; renderChips(); if (j.queued) { S.queue.push({ text, attachments: att }); paintQueue(); } else open(id);
}
$('#later').onclick = queueNext;
async function compactCmd() {
  if (!S.id || S.active) { toast('Rien à compresser (ou une réponse est en cours).', true); return; }
  toast('Compression du contexte…'); const id = S.id;
  const r = await post(`/api/convs/${id}/compact`); const j = await r.json().catch(() => ({}));
  if (!r.ok) { toast('⚠ ' + (j.error || 'erreur'), true); return; }
  toast(j.compacted ? 'Contexte compressé.' : 'Historique trop court : rien à compresser.');
  if (S.id === id) { S.msgs = (await J('/api/convs/' + id)).messages; render(true); }
}
async function send() {
  const q = $('#q'), text = q.value.trim();
  const mb = /^\/btw\s+([\s\S]+)/i.exec(text);
  if (mb) { if (!S.id) { toast('Ouvre d\'abord une conversation.', true); return; } q.value = ''; fit(); btw(mb[1].trim()); return; }
  if (/^\/compact\s*$/i.test(text)) { q.value = ''; fit(); compactCmd(); return; }
  if (!text && !S.att.length) return;
  if (S.active) { // tâche en cours : réponse immédiate à côté ; un fichier joint part « à la suite »
    if (S.att.length) return queueNext();
    q.value = ''; fit(); btw(text); return;
  }
  openSeq++; // une ouverture encore en vol ne doit pas écraser ce message
  if (!S.id) { const m = await J('/api/convs', { method: 'POST' }); S.id = m.id; S.btw = btwOf(m.id); }
  const id = S.id, att = S.att.map(a => a.path); q.value = ''; fit(); S.att = []; renderChips(); if (touch) q.blur();
  await api(`/api/convs/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ thinking: $('#think').checked, long: $('#long').checked, engine: engineNow() }) });
  const r = await post(`/api/convs/${id}/send`, { text, attachments: att });
  if (S.id !== id) return loadConvs(); // on est passé à un autre chat : rien à afficher ici
  S.loading = false;
  if (!r.ok) { const j = await r.json(); S.msgs.push({ role: 'user', content: text, attachments: att }); S.msgs.push({ role: 'notice', content: '⚠ ' + j.error, error: true }); render(true); return; }
  S.msgs.push({ role: 'user', content: text, attachments: att }); S.active = true; render(true); attach(id, 0); loadConvs();
}
function paintQueue() { $('#queue').innerHTML = S.queue.map(m => `<div class="qm"><span class="mut">En attente</span> ${esc(m.text || '(pièce jointe)')}</div>`).join(''); }
$('#send').onclick = send; $('#stop').onclick = async () => { if (!S.id) return; const j = await (await post(`/api/convs/${S.id}/stop`)).json();
  if (j.queued && (j.queued.text || j.queued.attachments.length)) { q.value = [j.queued.text, q.value].filter(Boolean).join('\n\n'); S.att.push(...j.queued.attachments.map(p => ({ path: p, name: p.replace('uploads/', '') }))); S.queue = []; paintQueue(); renderChips(); fit(); } };
const q = $('#q'); const fit = () => { q.style.height = 'auto'; q.style.height = Math.min(220, q.scrollHeight) + 'px'; }; q.oninput = fit;
const touch = matchMedia('(pointer: coarse)').matches; // au doigt, Entrée va à la ligne et le bouton envoie
q.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !touch) { e.preventDefault(); send(); } };
$('#att').onclick = () => $('#file').click();
$('#file').onchange = async e => { if (!S.id) { const m = await J('/api/convs', { method: 'POST' }); S.id = m.id; }
  for (const f of e.target.files) { const r = await api(`/api/convs/${S.id}/upload?name=${encodeURIComponent(f.name)}`, { method: 'POST', body: f }); if (r.ok) S.att.push(await r.json()); else toast('Envoi impossible : ' + f.name, true); } e.target.value = ''; renderChips(); };
document.addEventListener('paste', async e => { const fs = [...(e.clipboardData?.files || [])]; if (!fs.length) return; e.preventDefault(); if (!S.id) { const m = await J('/api/convs', { method: 'POST' }); S.id = m.id; }
  for (const f of fs) { const r = await api(`/api/convs/${S.id}/upload?name=${encodeURIComponent(f.name || 'collage-' + Date.now() + '.png')}`, { method: 'POST', body: f }); if (r.ok) S.att.push(await r.json()); } renderChips(); });
function renderChips() { $('#chips').innerHTML = S.att.map((a, i) => `<span>📎 ${esc(a.path.replace('uploads/', ''))} <b data-i="${i}" style="cursor:pointer">×</b></span>`).join(''); document.querySelectorAll('#chips b').forEach(b => b.onclick = () => { S.att.splice(+b.dataset.i, 1); renderChips(); }); }

// ---------- rendu ----------
function md(m, text) { const c = S.cache.get(m); if (c && c.n === text.length) return c.h; const h = DOMPurify.sanitize(marked.parse(text, { breaks: false, gfm: true })); S.cache.set(m, { n: text.length, h }); return h; }
// Lissage : le texte du message en cours s'affiche à vitesse régulière même si le réseau l'envoie par paquets (rattrape son retard en ~5 images)
function vis(m, key, live) { const full = m[key] || ''; if (!live) return full; const sk = '_s' + key; if (m[sk] === undefined || m[sk] > full.length) m[sk] = full.length; const sh = m[sk];
  if (sh < full.length) { m[sk] = sh + Math.max(1, Math.ceil((full.length - sh) / 5)); S.more = true; } let t = full.slice(0, m[sk]); const c = t.charCodeAt(t.length - 1); if (c >= 0xD800 && c <= 0xDBFF) t = t.slice(0, -1); return t; }
let rafP = false; const sched = () => { if (!rafP) { rafP = true; requestAnimationFrame(() => { rafP = false; render(); }); } };
function decorate(el) { el.querySelectorAll('details.blk').forEach(d => d.addEventListener('toggle', () => { d.open ? S.open.add(d.dataset.k) : S.open.delete(d.dataset.k); }));
  el.querySelectorAll('.a pre').forEach(p => { const b = document.createElement('button'); b.className = 'ghost cp'; b.textContent = 'Copier'; b.onclick = () => { navigator.clipboard.writeText(p.innerText.replace(/Copier$/, '')); b.textContent = 'Copié'; setTimeout(() => b.textContent = 'Copier', 1200); }; p.appendChild(b); });
  el.querySelectorAll('.a a').forEach(a => { a.target = '_blank'; a.rel = 'noopener noreferrer'; }); }
const dl = (p, inline) => `${B}/api/convs/${S.id}/file?path=${encodeURIComponent(p)}${inline ? '&inline=1' : ''}`;
function fileCard(f) { const n = f.path.split('/').pop(); const pv = /\.(pdf|png|jpe?g|gif|webp)$/i.test(n);
  return `<div class="fc"><span class="ic">${icon(n)}</span><div><div class="nm">${esc(n)}</div><div class="sz">${esc(f.path)}${f.size != null ? ' · ' + size(f.size) : ''}</div></div><span class="ac">${pv ? `<a class="ghost" target="_blank" rel="noopener" href="${dl(f.path, 1)}">Aperçu</a>` : ''}<a class="ghost" href="${dl(f.path)}" download>Télécharger</a></span></div>`; }
const brief = (name, a) => { try { const o = JSON.parse(a || '{}'); return name === 'bash' ? o.command : name === 'web_search' ? o.query : name === 'web_fetch' ? o.url : o.path || o.source || ''; } catch (_) { return ''; } };
function det(key, cls, head, inner, live, box) { const o = S.open.has(key) ? ' open' : ''; return `<details class="blk ${cls}" data-k="${key}"${o}><summary>${live ? '<i class="run"></i>' : ''}${head}</summary><div class="${box || 'in'}">${inner}</div></details>`; }
function render(forceBottom) {
  const th = $('#thread'), sc = $('#scroll'); if (forceBottom) S.pinned = true; const stick = S.pinned; S.more = false;
  const res = {}; S.msgs.forEach(m => { if (m.role === 'tool') res[m.tool_call_id] = m; });
  const shown = new Set(); const parts = [];
  if (!S.msgs.length) parts.push(S.loading ? '<div class="welcome"><small>Chargement…</small></div>' : '<div class="welcome">Que veux-tu faire ?<small>Shell, fichiers, web, PDF — tout ce qui est produit reste sur le serveur et se télécharge.</small></div>');
  // réponses à côté : en bas tant que la tâche tourne, sinon à l'endroit où la question a été posée
  const side = b => `<div class="u"><div class="b">${esc(b.q)}</div></div><div class="a btw">${b.a ? md(b, b.a) : '<span class="mut">…</span>'}</div>`;
  const atEnd = b => (S.active && b.live) || !(b.at < S.msgs.length), placed = S.btw.filter(b => !atEnd(b));
  // les étapes qui se suivent sans texte sont réunies dans un seul bloc replié
  let steps = [], nStep = 0, gKey = '', gRun = false, gErr = 0, gLast = '';
  const flush = () => { if (!steps.length) return; parts.push('<div class="a">' + (steps.length === 1 ? steps[0] : det(gKey, 'steps', `<b>${nStep ? nStep + ' étape' + (nStep > 1 ? 's' : '') : 'Réflexion'}</b> <span class="mut">${esc(gLast.slice(0, 70))}</span>${gErr ? ` <span class="err">· ${gErr} erreur${gErr > 1 ? 's' : ''}</span>` : ''}`, steps.join(''), gRun, 'gin')) + '</div>'); steps = []; nStep = 0; gKey = ''; gRun = false; gErr = 0; gLast = ''; };
  S.msgs.forEach((m, mi) => { let h = '';
    for (const b of placed) if (b.at === mi) { flush(); parts.push(side(b)); }
    if (m.role === 'user') { if (!m.hidden) { flush(); h += `<div class="u"><div class="b">${esc(m.content || '')}${(m.attachments || []).map(a => `<span class="at">📎 ${esc(a.replace('uploads/', ''))}</span>`).join('')}</div></div>`; } }
    else if (m.role === 'notice') { flush(); h += m.summary ? `<div class="a mut" style="font:14px system-ui">${det('s' + mi, '', '⟳ ' + esc(m.content), `<div style="white-space:pre-wrap">${esc(m.summary)}</div>`, false)}</div>` : `<div class="a ${m.error ? 'err' : 'mut'}" style="font:14px system-ui">${esc(m.content)}</div>`; }
    else if (m.role === 'assistant') {
      const live = S.active && mi === S.msgs.length - 1; const calls = m.tool_calls || [];
      if (m.reasoning) { const wait = live && !m.content && !calls.length; const r = det('r' + mi, 'think', wait ? 'Réflexion…' : 'Réflexion', esc(vis(m, 'reasoning', live)), wait); if (m.content) { flush(); h += `<div class="a">${r}</div>`; } else { gKey = gKey || 'g' + mi; steps.push(r); if (wait) gRun = true; } }
      if (m.content) { flush(); h += `<div class="a"><div class="md">${md(m, vis(m, 'content', live))}</div></div>`; }
      if (h) parts.push(h); h = '';
      for (const c of calls) { const r = res[c.id], run = !r && (S.running.has(c.id) || S.active); const b = brief(c.function.name, c.function.arguments);
        let args = c.function.arguments; try { const o = JSON.parse(args); args = c.function.name === 'bash' ? o.command : JSON.stringify(o, null, 1); } catch (_) {}
        gKey = gKey || 'g' + c.id; nStep++; if (run) gRun = true; if (r && r.error) gErr++; gLast = c.function.name.replace(/^mcp__ba__/, '') + ' ' + (b || '');
        steps.push(det('t' + c.id, '', `<b>${esc(c.function.name.replace(/^mcp__ba__/, ''))}</b> <span class="mut">${esc((b || '').slice(0, 90))}</span>${r && r.error ? ' <span class="err">· erreur</span>' : ''}`, `<span class="lbl">Entrée</span>${esc(args)}${r ? `<span class="lbl">Sortie</span>${esc(r.content)}` : run ? '<span class="lbl">En cours…</span>' : ''}`, run));
        if (r) for (const f of r.files || []) if (f.startsWith('outputs/')) shown.add(f); } }
    if (h) parts.push(h);
  });
  flush();
  for (const b of S.btw) if (atEnd(b)) parts.push(side(b));
  // cartes de fichiers livrables, en bas du dernier tour (dernier état de chaque fichier)
  // seules les livrables finales : les images ne s'affichent que si le tour n'a produit aucun document (sinon ce sont des intermédiaires)
  const isImg = p => /\.(png|jpe?g|gif|webp)$/i.test(p);
  if ([...shown].some(p => !isImg(p))) for (const p of [...shown]) if (isImg(p)) shown.delete(p);
  if (shown.size) parts.push(`<div class="files">${[...shown].map(p => fileCard({ path: p })).join('')}</div>`);
  // mise à jour partielle : seuls les blocs qui ont changé sont reconstruits (plus de clignotement, la sélection et les zones défilantes restent)
  const kids = th.children;
  for (let i = 0; i < parts.length; i++) { if (S.parts[i] === parts[i] && kids[i]) continue; let el = kids[i]; if (!el) { el = document.createElement('div'); el.className = 'mp'; th.appendChild(el); } el.innerHTML = parts[i]; decorate(el); }
  while (th.children.length > parts.length) th.lastChild.remove(); S.parts = parts;
  let pl = null; for (let i = S.msgs.length - 1; i >= 0 && !pl; i--) for (const c of [...(S.msgs[i].tool_calls || [])].reverse()) if (c.function.name === 'plan') { try { pl = JSON.parse(c.function.arguments); } catch (_) {} break; }
  const st = pl && Array.isArray(pl.steps) ? pl.steps : [], pe = $('#plan'), open_ = st.some(x => x.s !== 'done');
  const doing = st.find(x => x.s === 'doing') || st.find(x => x.s !== 'done'); let po = false; try { po = localStorage.getItem('ba_plan') === '1'; } catch (_) {}
  const ph = st.length && (S.active || open_) ? `<details${po ? ' open' : ''}><summary>Plan ${st.filter(x => x.s === 'done').length}/${st.length}${doing ? ' · ' + esc(doing.t) : ''}</summary>${st.map(x => `<div class="ps ${esc(x.s)}">${x.s === 'done' ? '✓' : x.s === 'doing' ? '▸' : '○'} ${esc(x.t)}</div>`).join('')}${pl.done_when ? `<div class="ps mut">Fini quand : ${esc(pl.done_when)}</div>` : ''}</details>` : '';
  if (pe._h !== ph) { pe._h = ph; pe.innerHTML = ph; const d = pe.querySelector('details'); if (d) d.querySelector('summary').addEventListener('click', () => setTimeout(() => { try { localStorage.setItem('ba_plan', d.open ? '1' : ''); } catch (_) {} pe._h = null; })); }
  if (S.busy) paintBusy();
  if (stick && !S.touching) { sc.scrollTop = sc.scrollHeight; S.top = sc.scrollTop; } // S.top : position connue, pour détecter une remontée
  if (S.more) sched();
}
// ---------- fichiers (panneau) ----------
$('#filesb').onclick = async () => { if (!S.id) return toast('Aucune conversation.'); const fl = await J(`/api/convs/${S.id}/files`); $('#zipa').href = `${B}/api/convs/${S.id}/zip`; $('#flist').innerHTML = fl.length ? fl.map(fileCard).join('') : '<span class="mut">Aucun fichier pour le moment.</span>'; $('#drawer').classList.remove('hide'); };
$('#dclose').onclick = () => $('#drawer').classList.add('hide');
// ---------- mobile ----------
const closeSide = () => { $('#side').classList.remove('open'); $('#scrim').classList.remove('open'); };
$('#burger').onclick = () => { $('#side').classList.add('open'); $('#scrim').classList.add('open'); }; $('#scrim').onclick = closeSide;

// suivi du bas : dès qu'on remonte (doigt, molette, barre), on ne force plus ; on reprend seulement quand on revient tout en bas
{ const sc = $('#scroll'); const gap = () => sc.scrollHeight - sc.scrollTop - sc.clientHeight;
  sc.addEventListener('wheel', e => { if (e.deltaY < 0) S.pinned = false; }, { passive: true });
  sc.addEventListener('touchstart', () => { S.touching = true; S.pinned = false; }, { passive: true });
  for (const ev of ['touchend', 'touchcancel']) sc.addEventListener(ev, () => { S.touching = false; if (gap() < 24) S.pinned = true; }, { passive: true });
  sc.addEventListener('scroll', () => { if (sc.scrollTop < (S.top || 0) - 1 && gap() > 4) S.pinned = false; else if (!S.touching && gap() < 24) S.pinned = true; S.top = sc.scrollTop; }, { passive: true }); }
// ---------- panneau GPU : replié en une petite ligne par défaut ----------
const podPaint = open => { document.querySelector('.pod').classList.toggle('mini', !open); $('#podh').setAttribute('aria-expanded', open); };
const podToggle = () => { const open = $('.pod').classList.contains('mini'); podPaint(open); try { localStorage.setItem('ba_pod', open ? '1' : ''); } catch (_) {} };
$('#podh').onclick = podToggle; $('#podh').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); podToggle(); } };
try { podPaint(localStorage.getItem('ba_pod') === '1'); } catch (_) {}
// clavier iPhone : la page prend la hauteur réellement visible
if (window.visualViewport) { const vh = () => { document.documentElement.style.setProperty('--vh', visualViewport.height + 'px'); window.scrollTo(0, 0); if (S.pinned) $('#scroll').scrollTop = 1e9; }; visualViewport.addEventListener('resize', vh); visualViewport.addEventListener('scroll', () => window.scrollTo(0, 0)); vh(); }
// au retour dans l'app, on rattrape la réponse en cours
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.id) open(S.id, true).catch(() => {}); });
function boot() { loadProfiles(); loadConvs(); pollPod(); render(); }
api('/api/status').then(r => r.ok ? gate(true) : gate(false)).catch(() => gate(false));
})();
