#!/usr/bin/env python3
# Ajoute la règle de tunnel Cloudflare (AGENT_HOSTNAME) ^/businessagent-secours -> 127.0.0.1:3052, avant ^/businessagent. --dry : ne modifie rien.
import base64, json, os, pathlib, re, sys, time, urllib.request
host = os.environ['AGENT_HOSTNAME']
h = pathlib.Path.home()
pem = (h / '.cloudflared/cert.pem').read_text()
c = json.loads(base64.b64decode(''.join(re.search(r'-----BEGIN ARGO TUNNEL TOKEN-----(.*?)-----END', pem, re.S).group(1).split())))
tid = re.search(r'^tunnel:\s*(\S+)', pathlib.Path('/etc/cloudflared/config.yml').read_text(), re.M).group(1)
url = f"https://api.cloudflare.com/client/v4/accounts/{c['accountID']}/cfd_tunnel/{tid}/configurations"
def call(method, body=None):
    r = urllib.request.Request(url, method=method, data=json.dumps(body).encode() if body else None, headers={'Authorization': 'Bearer ' + c['apiToken'], 'Content-Type': 'application/json', 'User-Agent': 'loubard-deploy'})
    return json.load(urllib.request.urlopen(r, timeout=30))['result']
cfg = call('GET')['config']
ing = cfg['ingress']
if any('businessagent-secours' in r.get('path', '') for r in ing): print('route déjà présente'); sys.exit()
i = next(i for i, r in enumerate(ing) if r.get('path') == '^/businessagent')
new = ing[:i] + [{'hostname': host, 'path': '^/businessagent-secours', 'service': 'http://127.0.0.1:3052'}] + ing[i:]
print(f'{len(ing)} règles, insertion en position {i}')
if '--dry' in sys.argv: sys.exit()
(h / f'cloudflared-config-backup-secours-{int(time.time())}.json').write_text(json.dumps(cfg, indent=1))
call('PUT', {'config': {**cfg, 'ingress': new}})
assert len(call('GET')['config']['ingress']) == len(ing) + 1
print('route ajoutée')
