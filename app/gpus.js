// GPU RunPod disponibles MAINTENANT (une requête catalogue), filtrés selon la mémoire exigée, classés par rapport vitesse/prix.
// « Vitesse » = bande passante mémoire constructeur (Go/s) : c'est ce qui limite le débit en génération de texte et pèse
// fortement en diffusion. Valeurs de spécifications relevées de mémoire, pas des mesures : ordre de grandeur seulement.
const BW = { // clé = nom court du catalogue
  'RTX A4000': 448, 'RTX A4500': 640, 'RTX A5000': 768, 'RTX A6000': 768, 'A40': 696, 'RTX 2000 Ada': 288, 'RTX 4000 Ada': 360, 'RTX 5000 Ada': 576, 'RTX 6000 Ada': 960,
  'L4': 300, 'L40': 864, 'L40S': 864, 'RTX 3090': 936, 'RTX 4090': 1008, 'RTX 5090': 1792, 'RTX PRO 4000': 672, 'RTX PRO 4500': 896, 'RTX PRO 4500 SE': 896, 'RTX PRO 5000': 1344,
  'RTX PRO 6000': 1792, 'RTX PRO 6000 WK': 1792, 'A100 PCIe': 1935, 'A100 SXM': 2039, 'H100 PCIe': 2000, 'H100 NVL': 3900, 'H100 SXM': 3350, 'H200 NVL': 4800, 'H200 SXM': 4800, 'B200': 8000, 'B300': 8000,
};
const OLD = /V100|\bT4\b|P4\b|P40|P100|K80|M60|GTX|TITAN|1080|2080|Quadro/i; // architectures trop anciennes pour nos images CUDA 12.8

// rp(method, path) → { status, j } ; opts : { need (Go), exclude (RegExp sur id), cloud, mincuda }
async function listAvailable(rp, { need = 0, exclude = null, cloud = 'SECURE', mincuda = '12.8' } = {}) {
  const r = await rp('GET', `/catalog/gpus?include=AVAILABILITY&product=POD&cloud=${cloud}&minCudaVersion=${mincuda}`);
  if (r.status !== 200) throw new Error('catalogue RunPod : HTTP ' + r.status + ' ' + (r.j.detail || r.j.title || ''));
  const all = Array.isArray(r.j) ? r.j : (r.j.gpus || []); const key = cloud.toLowerCase();
  const nv = all.filter(g => g.manufacturer === 'NVIDIA' && g[key] !== false && g.price && g.price[key] != null && !/MIG/i.test(g.id) && !OLD.test(g.id) && !(exclude && exclude.test(g.id)));
  const fits = nv.filter(g => g.memory >= need), avail = fits.filter(g => g.availability && g.availability !== 'NONE');
  const rows = avail.map(g => { const name = g.name || g.id.replace(/^NVIDIA /, ''), bw = BW[name] || null, price = g.price[key];
    return { id: g.id, name, memory: g.memory, price, availability: g.availability, bw, ratio: bw ? +(bw / price).toFixed(0) : null }; });
  rows.sort((a, b) => (b.ratio ?? -1) - (a.ratio ?? -1) || a.price - b.price);
  return { updated: Date.now(), need, rows, auto: autoPick(rows), unavailable: fits.length - avail.length, tooSmall: nv.length - fits.length };
}
// Ordre d'essai du mode Auto : meilleur rapport vitesse/prix d'abord, sans jamais dépasser 2,5× le prix du GPU le moins cher qui convient.
function autoPick(rows, n = 6, cap = 2.5) {
  if (!rows.length) return [];
  const min = Math.min(...rows.map(r => r.price));
  return rows.filter(r => r.price <= min * cap).sort((a, b) => (b.ratio ?? -1) - (a.ratio ?? -1) || a.price - b.price).slice(0, n).map(r => r.id);
}
module.exports = { listAvailable, autoPick, BW };
