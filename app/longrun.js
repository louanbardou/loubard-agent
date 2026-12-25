// Mode « longue tâche » : tant que le travail n'est pas fini et vérifié, le serveur relance le modèle (les deux moteurs).
const store = require('./store');
const MAX_ROUNDS = +(process.env.LONG_ROUNDS || 40), MAX_HOURS = +(process.env.LONG_HOURS || 12);
const RETRY = [1, 5, 15, 30, 30, 30, 30, 30, 30, 30]; // minutes après une erreur (modèle injoignable, quota Claude…)
const DONE = 'TÂCHE_TERMINÉE', BLOCKED = 'TÂCHE_BLOQUÉE';
const RULES = `\n\n# Long-run mode\nThis is a long task that must be carried through to the end. First record a detailed plan with the plan tool (steps and a verifiable done_when), keep it up to date after every step, and keep notes in /workspace/outputs/SUIVI.md (done, in progress, next) so you can resume at any time. The server relaunches you automatically until you declare the end. Only when everything is done AND verified, end your answer with the line ${DONE}. If you cannot continue without the user, end with ${BLOCKED} : <reason>.`;

const begin = () => ({ rounds: 0, start: Date.now(), errors: 0, idle: 0, checked: false });
// décide de la suite d'un tour : { prompt, delay, note } pour relancer, { note } pour s'arrêter
function next(id, turn, result) {
  const m = store.meta(id), s = m.longState || begin();
  const said = turn.filter(x => x.role === 'assistant').map(x => x.content || '').join('\n').trim().slice(-600);
  const acted = turn.some(x => x.role === 'assistant' && x.tool_calls?.length);
  const save = () => { m.longState = s; store.saveMeta(id, m); };
  const end = note => { delete m.longState; store.saveMeta(id, m); return { note }; };
  if (result === 'arrêté par l\'utilisateur') return end('');
  if (++s.rounds >= MAX_ROUNDS || Date.now() - s.start > MAX_HOURS * 3600e3) return end(`Longue tâche : limite atteinte (${s.rounds} relances). Envoie « continue » pour reprendre.`);
  if (result === 'erreur') {
    if (s.errors >= RETRY.length) return end('Longue tâche abandonnée : trop d\'erreurs de suite.');
    const min = RETRY[s.errors++]; s.nextAt = Date.now() + min * 60e3; save();
    return { delay: min * 60e3, note: `Longue tâche : erreur, nouvel essai dans ${min} min.`, prompt: 'La tentative précédente a échoué. Relis le plan et /workspace/outputs/SUIVI.md, puis reprends là où tu en étais.' };
  }
  s.errors = 0; delete s.nextAt;
  if (new RegExp(BLOCKED).test(said)) return end('Longue tâche en pause : le modèle a besoin de toi.');
  const open = (m.plan?.steps || []).filter(x => x.s !== 'done');
  if (new RegExp(DONE).test(said) && !open.length) {
    if (s.checked) return end(`Longue tâche terminée et vérifiée (${s.rounds} tours).`);
    s.checked = true; save();
    return { note: 'Longue tâche : vérification finale…', prompt: `Avant de clore, vérifie toi-même chaque étape et le critère de fin (ouvre les fichiers, lance les tests). Corrige ce qui manque. Si tout est bon, réponds par un court bilan terminé par ${DONE}.` };
  }
  s.checked = false; s.idle = acted ? 0 : s.idle + 1;
  if (s.idle >= 3) return end('Longue tâche arrêtée : trois tours sans aucune action.');
  save();
  return { note: `Longue tâche : ${open.length ? open.length + ' étape(s) restante(s), ' : ''}je continue (tour ${s.rounds + 1}).`, prompt: `Continue la longue tâche. ${open.length ? 'Étapes non terminées : ' + open.map(x => x.t).join(' ; ') + '. ' : ''}Mets le plan à jour. Quand tout est fini et vérifié, termine par ${DONE}.` };
}
module.exports = { next, begin, RULES };
