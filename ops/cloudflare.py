#!/usr/bin/env python3
"""Puts figment behind Cloudflare: a tunnel, and a client-certificate check in front of it.

    ops/cloudflare.py plan      say what would change
    ops/cloudflare.py apply     do it (safe to run again)
    ops/cloudflare.py remove    take it all away again

Add --other-zone when a listed certificate was issued through another zone of the same Cloudflare account.

Needs root and CF_API_TOKEN (docs/deploy.md lists what it may do). The host name and the certificate list come from the
settings of the installation this folder belongs to (ops/name.sh). Every apply makes a new edge token: Cloudflare gets
the token, this machine only its hash. It appends its own rules and never rewrites another host's. The DNS record comes
last, so the name never answers before the certificate rule is in force."""
import base64, hashlib, json, os, re, secrets, subprocess, sys, time, urllib.error, urllib.request

os.chdir(os.path.dirname(os.path.abspath(__file__)) + '/..')
name = subprocess.run(['bash', '-c', 'set -e; . ops/name.sh; echo $name'], check=True, capture_output=True, text=True).stdout.strip()
P = 'LONEVOYAGER' if name == 'lonevoyager' else 'FIGMENT' # an installation from before the new name
ENV, BACKUP, wire = f'/etc/{name}/{name}.env', f'/etc/{name}/backup', P.lower()
env = dict(re.findall(rf'^{P}_([A-Z_0-9]+)=(.*)$', open(ENV).read(), re.M))
host, edge = env['HOSTNAME'], secrets.token_hex(32)
certs = [p.split('=')[0].lower().replace(':', '') for p in env['CERTS'].split(',') if p]
if not os.environ.get('CF_API_TOKEN'): sys.exit('Set CF_API_TOKEN first. docs/deploy.md says where it comes from.')
if not re.fullmatch(r'[a-z0-9-]+(\.[a-z0-9-]+)+', host): sys.exit(f'Set {P}_HOSTNAME in {ENV} first.')
if not certs or not all(re.fullmatch(r'[0-9a-f]{64}', c) for c in certs): sys.exit(f'{P}_CERTS in {ENV} needs at least one sha256 fingerprint=name.')
words = [a for a in sys.argv[1:] if a != '--other-zone']
mode, elsewhere = words[0] if words else 'plan', '--other-zone' in sys.argv

def api(method, path, body=None, missing_ok=False):
    r = urllib.request.Request('https://api.cloudflare.com/client/v4' + path, method=method, data=None if body is None else json.dumps(body).encode(),
                               headers={'Authorization': 'Bearer ' + os.environ['CF_API_TOKEN'], 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(r, timeout=30) as f: d = json.load(f)
    except urllib.error.HTTPError as e:
        if missing_ok and e.code == 404: return None
        sys.exit(f'{method} {path.split("?")[0]}: {e.code} {e.read().decode()[:600]}' + ('\nThe token may not do this. docs/deploy.md lists the permissions it needs.' if e.code == 403 else ''))
    if not d.get('success'): sys.exit(f'{method} {path}: {d.get("errors")}')
    return d['result']

parts = host.split('.')
found = next((z for i in range(len(parts) - 1) for z in api('GET', '/zones?name=' + '.'.join(parts[i:]))), None)
if not found: sys.exit(f'This token sees no zone for {host}.')
zone, account = found['id'], found['account']['id']

GOOD = 'cf.tls_client_auth.cert_verified and not cf.tls_client_auth.cert_revoked and cf.tls_client_auth.cert_fingerprint_sha256 in {%s}' % ' '.join(f'"{c}"' for c in certs)
RULES = [
    ('http_request_firewall_custom', {'ref': f'{name}_require_certificate', 'description': f'{name}: only listed client certificates', 'enabled': True, 'action': 'block',
                                     'expression': f'(http.host eq "{host}" and not ({GOOD}))'}),
    # The zone may answer with a challenge page, which background requests cannot solve. The certificate already says who it is.
    ('http_request_firewall_custom', {'ref': f'{name}_no_challenge', 'description': f'{name}: no challenge page for a listed certificate', 'enabled': True, 'action': 'skip',
                                      'action_parameters': {'products': ['bic', 'securityLevel']}, 'logging': {'enabled': True}, 'expression': f'(http.host eq "{host}" and {GOOD})'}),
    ('http_request_late_transform', {'ref': f'{name}_assert_certificate', 'description': f'{name}: overwrite the certificate headers', 'enabled': True, 'action': 'rewrite',
                                    # For every request to the host, so a caller can never supply these headers itself.
                                    'expression': f'(http.host eq "{host}")',
                                    'action_parameters': {'headers': {f'x-{wire}-fingerprint': {'operation': 'set', 'expression': 'cf.tls_client_auth.cert_fingerprint_sha256'},
                                                                      f'x-{wire}-verified': {'operation': 'set', 'expression': 'to_string(cf.tls_client_auth.cert_verified)'},
                                                                      f'x-{wire}-edge': {'operation': 'set', 'value': edge}}}}),
]
sets = {p: api('GET', f'/zones/{zone}/rulesets/phases/{p}/entrypoint', missing_ok=True) for p, _ in RULES}
hosts = api('GET', f'/zones/{zone}/certificate_authorities/hostname_associations')['hostnames']
tunnel = next(iter(api('GET', f'/accounts/{account}/cfd_tunnel?is_deleted=false&name={name}')), None)
dns = api('GET', f'/zones/{zone}/dns_records?name={host}')
known = {c['fingerprint_sha256'].lower(): c for c in api('GET', f'/zones/{zone}/client_certificates?per_page=50')}
find = lambda p, ref: next((r for r in (sets[p] or {}).get('rules', []) if r.get('ref') == ref), None)

print(f'host         {host}: ' + (', '.join(f"{d['type']} {d['content']}" for d in dns) or 'no DNS record yet'))
for c in certs: print(f"certificate  {known[c]['common_name']}, {known[c]['status']}, expires {known[c]['expires_on'][:10]}" if c in known else f'certificate  {c[:12]}… is not issued by this zone')
print(f"certificate checks are on for  {', '.join(hosts)}" + ('' if host in hosts else f'  (adding {host})'))
for p, rule in RULES: print(f"{p}: {len((sets[p] or {}).get('rules', []))} rules, {rule['ref']} " + ('is there' if find(p, rule['ref']) else 'to be added'))
print('tunnel       ' + (tunnel['id'] if tunnel else 'to be created'))
if any(c in known and known[c]['status'] != 'active' for c in certs): sys.exit('a listed certificate is not active')
if not elsewhere and any(c not in known for c in certs): sys.exit('a listed certificate is not from this zone; if it is from another zone of this account, add --other-zone')
if mode == 'plan': sys.exit()

os.makedirs(BACKUP, mode=0o700, exist_ok=True)
with os.fdopen(os.open(f"{BACKUP}/cloudflare-{time.strftime('%Y%m%d-%H%M%S')}.json", os.O_WRONLY | os.O_CREAT, 0o600), 'w') as f: json.dump({'rulesets': sets, 'hostnames': hosts, 'dns': dns}, f, indent=1)

if mode == 'remove':
    for d in dns:
        if d['type'] == 'CNAME' and d['content'].endswith('.cfargotunnel.com'): api('DELETE', f"/zones/{zone}/dns_records/{d['id']}")
    for p, rule in RULES:
        r = find(p, rule['ref'])
        if r: api('DELETE', f"/zones/{zone}/rulesets/{sets[p]['id']}/rules/{r['id']}")
    if host in hosts: api('PUT', f'/zones/{zone}/certificate_authorities/hostname_associations', {'hostnames': [h for h in hosts if h != host]})
    if tunnel: api('DELETE', f"/accounts/{account}/cfd_tunnel/{tunnel['id']}?cascade=true")
    sys.exit(print('removed'))
if mode != 'apply': sys.exit(__doc__)
if any(not (d['type'] == 'CNAME' and tunnel and d['content'] == tunnel['id'] + '.cfargotunnel.com') for d in dns): sys.exit(f'{host} already points somewhere else; not touching it')

for p, rule in RULES:
    old = find(p, rule['ref'])
    if old: api('PATCH', f"/zones/{zone}/rulesets/{sets[p]['id']}/rules/{old['id']}", rule)
    elif sets[p]: api('POST', f"/zones/{zone}/rulesets/{sets[p]['id']}/rules", rule)
    else: sets[p] = api('PUT', f'/zones/{zone}/rulesets/phases/{p}/entrypoint', {'rules': [rule]})
if host not in hosts: api('PUT', f'/zones/{zone}/certificate_authorities/hostname_associations', {'hostnames': hosts + [host]})
if not tunnel: tunnel = api('POST', f'/accounts/{account}/cfd_tunnel', {'name': name, 'config_src': 'cloudflare', 'tunnel_secret': base64.b64encode(secrets.token_bytes(32)).decode()})
api('PUT', f"/accounts/{account}/cfd_tunnel/{tunnel['id']}/configurations", {'config': {'ingress': [{'hostname': host, 'service': f"http://127.0.0.1:{env.get('PORT', '8790')}"}, {'service': 'http_status:404'}]}})
with os.fdopen(os.open(f'/etc/{name}/tunnel.env', os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), 'w') as f: f.write('TUNNEL_TOKEN=' + api('GET', f"/accounts/{account}/cfd_tunnel/{tunnel['id']}/token") + '\n')
check = api('GET', f'/zones/{zone}/rulesets/phases/http_request_firewall_custom/entrypoint')
if not any(r.get('ref') == f'{name}_require_certificate' and r['enabled'] and host in r['expression'] for r in check['rules']): sys.exit('the certificate rule is not in force; no DNS record was made')
if not dns: api('POST', f'/zones/{zone}/dns_records', {'type': 'CNAME', 'name': host, 'content': tunnel['id'] + '.cfargotunnel.com', 'proxied': True, 'comment': name})
text = re.sub(rf'^{P}_EDGE_SHA256=.*$', f'{P}_EDGE_SHA256=' + hashlib.sha256(edge.encode()).hexdigest(), open(ENV).read(), flags=re.M)
with open(ENV, 'w') as f: f.write(text)
subprocess.run(['systemctl', 'enable', '--quiet', f'{name}-tunnel'], check=True); subprocess.run(['systemctl', 'restart', name, f'{name}-tunnel'], check=True)
print(f'done: https://{host} answers in about a minute')
