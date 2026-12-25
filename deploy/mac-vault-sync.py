#!/usr/bin/env python3
"""Synchro à trois voies du coffre Obsidian du Mac avec serveur:~/vault. Rien n'est effacé sans copie :
les conflits gardent les deux versions, les suppressions venues du serveur vont dans ~/.local/share/agent-vault/corbeille."""
import datetime, fcntl, hashlib, io, json, os, re, shutil, subprocess, sys, tarfile
from pathlib import Path

LOCAL = Path(os.environ.get('VAULT_LOCAL', str(Path.home() / 'Obsidian')))
HOST = os.environ.get('VAULT_HOST', 'myserver')
REMOTE = os.environ.get('VAULT_REMOTE', 'python3 Projects/businessagent/deploy/vault-server.py')
HOME = Path(os.environ.get('VAULT_STATE', str(Path.home() / '.local/share/agent-vault')))
SECRET = re.compile(rb'-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-[A-Za-z0-9_-]{20,}|cfut_\w{20,}|cfk_\w{20,}|ghp_\w{20,}|hf_[A-Za-z]{20,}|rpa_\w{20,}|gsk_\w{20,}|AKIA[0-9A-Z]{16}|lv_[a-f0-9]{8}_[\w-]{40,}|eyJ[\w-]{15,}\.[\w-]{15,}\.[\w-]{15,})\b|Bearer [A-Za-z0-9_\-.]{32,}|(?:mot de passe|password|passwd|token|secret|api[ _-]?key|cl\xc3\xa9 api)\s*[:=]\s*[`"\']?(?=[^\s`"\'<>]*\d)[^\s`"\'<>]{8,}', re.I)
BADNAME = re.compile(r'(^|/)(\.env[^/]*|[^/]*\.(pem|key|p12|keychain)|id_(rsa|ed25519)[^/]*|credentials[^/]*)$', re.I)
h = lambda b: hashlib.sha256(b).hexdigest()

def ssh(args, data=None):
    return subprocess.run(['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', HOST, f'{REMOTE} {args}'], input=data, capture_output=True, check=True, timeout=600).stdout

def scan():
    notes, excluded = {}, set()
    for root, dirs, names in os.walk(LOCAL):
        rel_root = os.path.relpath(root, LOCAL)
        dirs[:] = [d for d in dirs if not d.startswith('.') and not (rel_root == '.' and d == 'Voice') and not os.path.islink(os.path.join(root, d))]
        for n in names:
            p = Path(root) / n
            if n.startswith('.') or p.is_symlink(): continue
            rel = str(p.relative_to(LOCAL))
            if BADNAME.search(rel) or p.stat().st_size > 20_000_000: excluded.add(rel); continue
            data = p.read_bytes()
            if SECRET.search(data): excluded.add(rel); continue
            notes[rel] = h(data)
    return notes, excluded

def fetch(rels):
    if not rels: return {}
    out = ssh('get', json.dumps(sorted(rels)).encode())
    with tarfile.open(fileobj=io.BytesIO(out), mode='r:') as t:
        return {m.name: t.extractfile(m).read() for m in t if m.isfile() and m.name in rels}

def inside(rel):
    parts = rel.split('/')
    if rel.startswith('/') or any(x in ('', '..') or x.startswith('.') for x in parts): raise ValueError('chemin refusé : ' + rel)
    p = LOCAL
    for x in parts:
        p = p / x
        if p.is_symlink(): raise ValueError('lien refusé : ' + rel)
    return p

def trash(rel):
    dst = HOME / 'corbeille' / datetime.datetime.now().strftime('%Y%m%d-%H%M%S') / rel
    dst.parent.mkdir(parents=True, exist_ok=True); shutil.move(str(inside(rel)), dst)

def put(rel, data, expected):
    p = inside(rel)
    if (h(p.read_bytes()) if p.is_file() else None) != expected: return False  # modifié entre-temps : au prochain passage
    p.parent.mkdir(parents=True, exist_ok=True); tmp = p.parent / f'.tmp-sync-{os.getpid()}'; tmp.write_bytes(data); os.replace(tmp, p)
    return True

def conflict_name(rel):
    stem, ext = os.path.splitext(rel)
    return f"{stem} (conflit serveur {datetime.datetime.now():%Y-%m-%d %H%M%S}){ext}"

def main():
    HOME.mkdir(parents=True, exist_ok=True)
    lock = open(HOME / 'lock', 'w')
    try: fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError: return
    if not LOCAL.is_dir(): sys.exit('coffre introuvable : rien fait')
    sf = HOME / 'state.json'
    state = json.loads(sf.read_text()) if sf.exists() else {'notes': {}, 'voice': {}}
    base, wbase = state['notes'], state['voice']
    mac, excluded = scan()
    if base and not mac: sys.exit('coffre vide alors qu’il ne l’était pas : rien fait')
    remote = json.loads(ssh('manifest'))
    srv = remote['notes']
    pull, push, dele_srv, dele_mac, conflicts, new = [], [], [], [], [], {}
    for rel in sorted(set(mac) | set(srv) | set(base)):
        if rel in excluded: continue
        m, s, b = mac.get(rel), srv.get(rel), base.get(rel)
        if m == s:
            if m: new[rel] = m
        elif m == b: (dele_mac if s is None else pull).append(rel)
        elif s == b: (dele_srv if m is None else push).append(rel)
        elif m is None: pull.append(rel)        # une modification l'emporte sur une suppression
        elif s is None: push.append(rel)
        else: conflicts.append(rel)
    total = max(len(base), 1)
    if (len(dele_mac) > max(20, total * .3) or len(dele_srv) > max(20, total * .3)) and '--force' not in sys.argv:
        sys.exit(f'trop de suppressions ({len(dele_mac)} sur le Mac, {len(dele_srv)} sur le serveur) : rien fait (--force pour confirmer)')
    got = fetch(set(pull) | set(conflicts))
    send = {}
    for rel in pull:
        if rel in got and put(rel, got[rel], mac.get(rel)): new[rel] = h(got[rel])
        elif rel in base: new[rel] = base[rel]
    for rel in conflicts:
        if rel not in got: continue
        other = conflict_name(rel)
        if put(other, got[rel], None):
            send[other] = got[rel]; new[other] = h(got[rel]); push.append(rel)
    for rel in push:
        data = inside(rel).read_bytes()
        if not SECRET.search(data): send[rel] = data; new[rel] = h(data)
    if send or dele_srv:
        buf = io.BytesIO()
        with tarfile.open(fileobj=buf, mode='w') as t:
            def add(name, data):
                i = tarfile.TarInfo(name); i.size = len(data); t.addfile(i, io.BytesIO(data))
            add('__ops__.json', json.dumps({'delete': dele_srv}).encode())
            for rel, data in send.items():
                if rel not in excluded: add(rel, data)
        ssh('apply', buf.getvalue())
    for rel in dele_mac:
        p = inside(rel)
        if p.is_file() and h(p.read_bytes()) == base.get(rel): trash(rel)
    # Voice/ : sens unique, serveur -> Mac
    want = remote['voice']; wnew = {}; need = set()
    for rel, s in want.items():
        p = inside(rel); m = h(p.read_bytes()) if p.is_file() else None
        if m == s: wnew[rel] = s
        else: need.add(rel)
    got = fetch(need)
    for rel, data in got.items():
        p = inside(rel); m = h(p.read_bytes()) if p.is_file() else None
        if m and m != wbase.get(rel): put(conflict_name(rel), p.read_bytes(), None)
        if put(rel, data, m): wnew[rel] = h(data)
    for rel, b in wbase.items():
        if rel not in want:
            p = inside(rel)
            if p.is_file() and h(p.read_bytes()) == b: p.unlink()  # supprimé dans Voice : disparaît vraiment
    sf.with_suffix('.tmp').write_text(json.dumps({'notes': new, 'voice': wnew})); os.replace(sf.with_suffix('.tmp'), sf)
    line = f"{datetime.datetime.now():%F %T} reçues {len(pull)}, envoyées {len(push)}, conflits {len(conflicts)}, supprimées mac {len(dele_mac)} / serveur {len(dele_srv)}, voice {len(need)}, exclues {len(excluded)}"
    print(line)
    if '--list-excluded' in sys.argv: print('\n'.join(sorted(excluded)))

if __name__ == '__main__': main()
