// Machines virtuelles de l'agent (LXD). Il y est root ; elles sont isolées de l'hôte, du LAN et de Tailscale.
// Seules les instances préfixées « ul- » sont gérées ici.
const fs = require('fs');
const { spawn } = require('child_process');

const SNAP = '/snap/lxd/current/bin/lxc'; // binaire direct : « snap run » ne fonctionne pas sous NoNewPrivileges
const BIN = process.env.LXC_BIN || (fs.existsSync(SNAP) ? SNAP : 'lxc');
const ENVL = { ...process.env, LXD_DIR: process.env.LXD_DIR || '/var/snap/lxd/common/lxd', HOME: process.env.HOME || require('os').homedir() };
const PREFIX = process.env.VM_PREFIX || 'ul-';
const MAX_VMS = +(process.env.MAX_VMS || 3), MAX_MEM = +(process.env.VMS_MAX_MEM_GB || 12);
const IMAGE = process.env.VM_IMAGE || 'ubuntu:24.04';

function lxc(args, { ms = 60000, signal } = {}) {
  return new Promise(res => {
    const c = spawn(BIN, args, { env: ENVL, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', std = ''; const add = d => { out += d; if (out.length > 400e3) out = out.slice(-300e3); };
    c.stdout.on('data', d => { add(d); std += d; }); c.stderr.on('data', add); // std : JSON sans les messages de lxc
    const kill = () => c.kill('SIGKILL'); const t = setTimeout(kill, ms);
    if (signal) { if (signal.aborted) kill(); else signal.addEventListener('abort', kill, { once: true }); }
    c.on('close', code => { clearTimeout(t); res({ code: code === null ? 137 : code, out, std }); });
    c.on('error', e => { clearTimeout(t); res({ code: 1, out: String(e) }); });
  });
}
const okName = n => /^[a-z]([a-z0-9-]{0,28}[a-z0-9])?$/.test(String(n || ''));
const full = n => { if (!okName(n)) throw new Error('nom de VM invalide (a-z, 0-9, -, commence par une lettre)'); return PREFIX + n; };

async function list() {
  const r = await lxc(['list', '--format', 'json']);
  if (r.code) throw new Error('LXD indisponible : ' + r.out.slice(0, 300));
  return JSON.parse(r.std).filter(i => i.name.startsWith(PREFIX)).map(i => ({
    name: i.name.slice(PREFIX.length), status: i.status, cpus: +(i.config['limits.cpu'] || 1), memGb: parseInt(i.config['limits.memory'] || '1', 10),
    ip: Object.values(i.state?.network || {}).flatMap(x => x.addresses || []).find(a => a.family === 'inet' && a.scope === 'global')?.address || '' }));
}

async function ready(vm, signal) { // l'agent LXD de la VM met un moment à répondre après le démarrage
  for (let i = 0; i < 90; i++) {
    if (signal?.aborted) throw new Error('arrêté');
    if (!(await lxc(['exec', vm, '--', 'bash', '-c', 'ip -4 route show default | grep -q . && getent hosts ubuntu.com >/dev/null'], { ms: 10000 })).code) return;
    await new Promise(r => setTimeout(r, 2000));
  }
  throw new Error('la VM ou son réseau ne répond pas après 3 minutes');
}

let creating = Promise.resolve();
function create(name, { cpus = 2, memory_gb = 4, disk_gb = 20 } = {}, signal) {
  const job = creating.catch(() => {}).then(async () => {
    const vm = full(name), all = await list();
    if (all.some(v => v.name === name)) throw new Error('cette VM existe déjà');
    const c = Math.max(1, Math.min(4, cpus | 0 || 2)), m = Math.max(1, Math.min(8, memory_gb | 0 || 4)), d = Math.max(10, Math.min(40, disk_gb | 0 || 20));
    if (all.length >= MAX_VMS) throw new Error(`limite de ${MAX_VMS} VM atteinte, supprimes-en une`);
    if (all.reduce((n, v) => n + v.memGb, 0) + m > MAX_MEM) throw new Error(`limite de ${MAX_MEM} Go de mémoire pour l'ensemble des VM`);
    const r = await lxc(['launch', IMAGE, vm, '--vm', '--profile', 'ulvm', '-c', 'limits.cpu=' + c, '-c', `limits.memory=${m}GiB`, '-d', `root,size=${d}GiB`], { ms: 900000, signal });
    if (r.code) { await lxc(['delete', '-f', vm]); throw new Error('création impossible : ' + r.out.slice(-600)); }
    await ready(vm, signal);
    return (await list()).find(v => v.name === name);
  });
  creating = job; return job;
}

async function exec(name, command, { timeoutS = 120, signal } = {}) {
  const t = Math.max(1, Math.min(900, timeoutS | 0 || 120));
  return lxc(['exec', full(name), '--', 'timeout', '-k', '5', String(t), 'bash', '-lc', String(command)], { ms: (t + 20) * 1000, signal });
}
async function action(name, what) {
  const vm = full(name);
  const args = { start: ['start', vm], stop: ['stop', vm, '--force'], delete: ['delete', '-f', vm] }[what];
  if (!args) throw new Error('action inconnue');
  const r = await lxc(args, { ms: 180000 }); if (r.code) throw new Error(r.out.slice(-400));
  if (what === 'start') await ready(vm);
  return true;
}
module.exports = { create, exec, list, action, okName, PREFIX };
