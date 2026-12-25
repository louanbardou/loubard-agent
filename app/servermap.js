// Fiche du serveur : état réel (services, conteneurs, disques, ports, projets) + le brief ~/README.md.
// Écrite dans /shared/SERVEUR.md toutes les heures ; un extrait est donné aux modèles à chaque message.
const fs = require('fs'), path = require('path');
const { execFile } = require('child_process');
const store = require('./store');
const FILE = path.join(store.SHARED, 'SERVEUR.md');
const README = process.env.SERVER_README || path.join(require('os').homedir(), 'README.md');
let brief = '';
const run = (cmd, args) => new Promise(r => execFile(cmd, args, { timeout: 15000 }, (e, so) => r(e ? '' : so.trim())));
const redact = t => String(t).replace(/((?:mot de passe|password|passwd|token|jeton|secret|clé|key)\s*[:=]\s*)(`?)[^\s`|]{6,}\2/gi, '$1<masqué>').replace(/\b(sk-[\w-]{10,}|cfut_\w+|cfk_\w+|ghp_\w+|hf_\w+|rpa_\w+|[A-Fa-f0-9]{40,}|eyJ[\w-]{20,}\.[\w-]+\.[\w-]+)\b/g, '<masqué>');
const section = (md, n) => { const m = new RegExp(`^## ${n}\\..*$[\\s\\S]*?(?=^## |(?![\\s\\S]))`, 'm').exec(md); return m ? m[0].trim() : ''; };
async function refresh() {
  const [svc, dock, df, mem, up, ports] = await Promise.all([
    run('systemctl', ['list-units', '--type=service', '--state=running', '--no-pager', '--plain', '--no-legend']), run('docker', ['ps', '-a', '--format', '{{.Names}} ({{.Status}})']),
    run('df', ['-h', '--output=target,size,used,avail,pcent', '/']), run('free', ['-h']), run('uptime', ['-p']), run('ss', ['-Hltnp'])]);
  const failed = await run('systemctl', ['--failed', '--no-legend', '--plain', '--no-pager']);
  let projects = []; try { projects = fs.readdirSync(path.join(require('os').homedir(), 'Projects'), { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name); } catch (_) {}
  const names = svc.split('\n').map(l => l.split(/\s+/)[0].replace(/\.service$/, '')).filter(n => n && !/^(systemd|dbus|getty|user@|polkit|udisks|multipathd|ModemManager|thermald|rsyslog|snapd|networkd-dispatcher|wha-ask@)/.test(n));
  const owners = {}; for (const l of ports.split('\n')) { const pt = (l.split(/\s+/)[3] || '').split(':').pop(), pid = /pid=(\d+)/.exec(l); if (!pid) continue; try { const u = /([\w@.-]+)\.service/.exec(fs.readFileSync(`/proc/${pid[1]}/cgroup`, 'utf8')); if (u && !/^user@/.test(u[1])) owners[pt] = u[1]; } catch (_) {} }
  const state = `## État au ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC\n- Allumé ${up.replace('up ', 'depuis ')}\n- Services actifs : ${names.join(', ')}\n- Services en échec : ${failed.split('\n').map(l => l.split(/\s+/)[0]).filter(Boolean).join(', ') || 'aucun'}\n- Conteneurs : ${dock.split('\n').filter(l => !/^bsbx-/.test(l)).join(', ')}\n- Port → service : ${Object.entries(owners).sort((a, b) => a[0] - b[0]).map(([p, n]) => p + ' ' + n).join(', ')}\n- Ports en écoute : ${[...new Set(ports.split('\n').map(l => (l.split(/\s+/)[3] || '').split(':').pop()).filter(Boolean))].sort((a, b) => a - b).join(' ')}\n- Projets dans /home/lif/Projects : ${projects.join(', ')}\n\`\`\`\n${df}\n${mem}\n\`\`\``;
  let md = ''; try { md = redact(fs.readFileSync(README, 'utf8')); } catch (_) {}
  brief = state + '\n\n' + [section(md, 1), section(md, 3), section(md, 4)].filter(Boolean).join('\n\n').slice(0, 9000);
  const tmp = FILE + `.tmp-${process.pid}`; try { fs.rmSync(tmp, { force: true }); fs.writeFileSync(tmp, `# serveur : vue d'ensemble\n\n${state}\n\n---\n\n${md}\n`, { flag: 'wx', mode: 0o644 }); fs.renameSync(tmp, FILE); } catch (e) { console.error('fiche serveur :', e.message); }
}
const prompt = () => brief ? `\n\n# Server overview (serveur)\nAlready known: do not explore the server to rediscover this. Full brief (mail, AI, auth, deploy, pitfalls, commands): /shared/SERVEUR.md. Services listed here are read-only information; verify before changing anything.\n${brief}` : '';
function start() { refresh().catch(e => console.error('fiche serveur :', e.message)); setInterval(() => refresh().catch(() => {}), 3600e3).unref(); }
module.exports = { start, refresh, prompt };
