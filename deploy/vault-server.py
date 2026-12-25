#!/usr/bin/env python3
"""Côté serveur de la synchro Mac : manifest | get | apply, sur ~/vault (historique git)."""
import hashlib, io, json, os, subprocess, sys, tarfile
from pathlib import Path

V = Path(os.environ.get('VAULT_DIR', str(Path.home() / 'vault')))

def git(*a):
    subprocess.run(['git', '-C', str(V), '-c', 'user.name=vault', '-c', 'user.email=vault@localhost', *a], check=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

def commit(msg): git('add', '-A'); git('commit', '-q', '-m', msg)

def safe(rel):
    parts = rel.split('/')
    if not rel or rel.startswith('/') or any(p in ('', '..') or p.startswith('.') for p in parts): raise ValueError('chemin refusé')
    p = V
    for part in parts:
        p = p / part
        if p.is_symlink(): raise ValueError('lien refusé')
    return p

def files(sub):
    out = {}
    base = V / sub if sub else V
    for root, dirs, names in os.walk(base):
        dirs[:] = [d for d in dirs if not d.startswith('.') and not (sub == '' and root == str(V) and d == 'Voice') and not os.path.islink(os.path.join(root, d))]
        for n in names:
            p = Path(root) / n
            if n.startswith('.') or p.is_symlink(): continue
            out[str(p.relative_to(V))] = hashlib.sha256(p.read_bytes()).hexdigest()
    return out

cmd = sys.argv[1]
if cmd == 'manifest':
    commit('modifications sur le serveur')
    print(json.dumps({'notes': files(''), 'voice': files('Voice') if (V / 'Voice').is_dir() else {}}))
elif cmd == 'get':
    with tarfile.open(fileobj=sys.stdout.buffer, mode='w|') as t:
        for rel in json.load(sys.stdin):
            p = safe(rel)
            if p.is_file(): t.add(p, arcname=rel, recursive=False)
elif cmd == 'apply':  # tar : « __ops__.json » = suppressions, puis les fichiers à écrire
    with tarfile.open(fileobj=sys.stdin.buffer, mode='r|') as t:
        for m in t:
            if not m.isfile(): continue
            data = t.extractfile(m).read()
            if m.name == '__ops__.json':
                for rel in json.loads(data).get('delete', []):
                    p = safe(rel)
                    if rel.split('/')[0] != 'Voice' and p.is_file(): p.unlink()
                continue
            if m.name.split('/')[0] == 'Voice': continue
            p = safe(m.name); p.parent.mkdir(parents=True, exist_ok=True)
            tmp = p.parent / f'.tmp-{os.getpid()}'; tmp.write_bytes(data); os.replace(tmp, p)
    commit('synchro depuis le Mac')
