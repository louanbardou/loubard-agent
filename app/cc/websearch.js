// Recherche web en ligne de commande (DuckDuckGo HTML), pour le mode Claude Code : node /opt/cc/lib/websearch.js "requête"
const q = process.argv.slice(2).join(' ').trim();
if (!q) { console.error('usage : websearch.js "requête"'); process.exit(2); }
(async () => {
  const r = await fetch('https://html.duckduckgo.com/html/', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Chrome/124 Safari/537.36' }, body: 'q=' + encodeURIComponent(q) });
  const h = await r.text(), out = [];
  const strip = s => (s || '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
  const re = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:class="result__snippet"[^>]*>([\s\S]*?)<\/a>)?/g; let m;
  while ((m = re.exec(h)) && out.length < 8) {
    let u = m[1]; const x = /uddg=([^&]+)/.exec(u); if (x) u = decodeURIComponent(x[1]); if (u.startsWith('//')) u = 'https:' + u;
    out.push(`${out.length + 1}. ${strip(m[2])}\n   ${u}\n   ${strip(m[3])}`);
  }
  console.log(out.length ? out.join('\n') : 'Aucun résultat : réessaie avec d\'autres mots.');
})().catch(e => { console.error('recherche impossible : ' + e.message); process.exit(1); });
