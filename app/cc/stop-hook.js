// Hook « Stop » de Claude Code : avant de laisser l'agent conclure une tâche qui a demandé plusieurs actions,
// on lui demande UNE fois de vérifier son livrable (exit 2 + message = l'agent continue). Une seule fois par session.
const fs = require('fs');
let raw = ''; process.stdin.on('data', d => raw += d); process.stdin.on('end', () => {
  let j = {}; try { j = JSON.parse(raw); } catch (_) {}
  if (j.stop_hook_active) process.exit(0);
  const mark = '/workspace/.home/.stop-checked-' + String(j.session_id || 'x').replace(/[^\w-]/g, '');
  if (fs.existsSync(mark)) process.exit(0);
  let n = 0; try { n = (fs.readFileSync(j.transcript_path, 'utf8').match(/"type":"tool_use"/g) || []).length; } catch (_) {}
  if (n < 5) process.exit(0);
  try { fs.writeFileSync(mark, '1'); } catch (_) {}
  console.error('Avant de conclure : vérifie ton livrable (ouvre-le, teste-le, regarde le rendu) et confirme que chaque point de la demande et chaque étape du plan est faite. Si quelque chose manque ou est faux, corrige-le ; si tout est bon, redonne seulement un court résumé final.');
  process.exit(2);
});
