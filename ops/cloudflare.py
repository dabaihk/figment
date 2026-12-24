#!/usr/bin/env python3
"""Puts lonevoyager behind Cloudflare: a tunnel, and a client-certificate check in front of it.

    ops/cloudflare.py plan      say what would change
    ops/cloudflare.py apply     do it (safe to run again)
    ops/cloudflare.py remove    take it all away again

Reads CF_API_TOKEN, CF_ZONE_ID and CF_ACCOUNT_ID from the environment, and the host name and the certificate list from
/etc/lonevoyager/lonevoyager.env. Every apply makes a new edge token: Cloudflare gets
the token, this machine only its hash. It appends its own rules and never rewrites another host's. The DNS record comes
last, so the name never answers before the certificate rule is in force."""
import base64, hashlib, json, os, re, secrets, sys, time, urllib.error, urllib.request

ENV, BACKUP = '/etc/lonevoyager/lonevoyager.env', '/etc/lonevoyager/backup'
env = dict(re.findall(r'^([A-Z_]+)=(.*)$', open(ENV).read(), re.M))
host, edge = env['LONEVOYAGER_HOSTNAME'], secrets.token_hex(32)
certs = [p.split('=')[0].lower().replace(':', '') for p in env['LONEVOYAGER_CERTS'].split(',') if p]
unset = [k for k in ('CF_API_TOKEN', 'CF_ZONE_ID', 'CF_ACCOUNT_ID') if not os.environ.get(k)]
if unset: sys.exit('Set ' + ', '.join(unset) + ' first. docs/deploy.md says where they come from.')
zone, account = os.environ['CF_ZONE_ID'], os.environ['CF_ACCOUNT_ID']
if not re.fullmatch(r'[a-z0-9.-]+', host): sys.exit(f'Set LONEVOYAGER_HOSTNAME in {ENV} first.')
if not certs or not all(re.fullmatch(r'[0-9a-f]{64}', c) for c in certs): sys.exit(f'LONEVOYAGER_CERTS in {ENV} needs at least one sha256 fingerprint=name.')
mode = sys.argv[1] if len(sys.argv) > 1 else 'plan'

def api(method, path, body=None, missing_ok=False):
    r = urllib.request.Request('https://api.cloudflare.com/client/v4' + path, method=method, data=None if body is None else json.dumps(body).encode(),
                               headers={'Authorization': 'Bearer ' + os.environ['CF_API_TOKEN'], 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(r, timeout=30) as f: d = json.load(f)
    except urllib.error.HTTPError as e:
        if missing_ok and e.code == 404: return None
        sys.exit(f'{method} {path.split("?")[0]}: {e.code} {e.read().decode()[:600]}')
    if not d.get('success'): sys.exit(f'{method} {path}: {d.get("errors")}')
    return d['result']

GOOD = 'cf.tls_client_auth.cert_verified and not cf.tls_client_auth.cert_revoked and cf.tls_client_auth.cert_fingerprint_sha256 in {%s}' % ' '.join(f'"{c}"' for c in certs)
RULES = [
    ('http_request_firewall_custom', {'ref': 'lonevoyager_require_certificate', 'description': 'lonevoyager: only listed client certificates', 'enabled': True, 'action': 'block',
                                     'expression': f'(http.host eq "{host}" and not ({GOOD}))'}),
    # The zone may answer with a challenge page, which background requests cannot solve. The certificate already says who it is.
    ('http_request_firewall_custom', {'ref': 'lonevoyager_no_challenge', 'description': 'lonevoyager: no challenge page for a listed certificate', 'enabled': True, 'action': 'skip',
                                      'action_parameters': {'products': ['bic', 'securityLevel']}, 'logging': {'enabled': True}, 'expression': f'(http.host eq "{host}" and {GOOD})'}),
    ('http_request_late_transform', {'ref': 'lonevoyager_assert_certificate', 'description': 'lonevoyager: overwrite the certificate headers', 'enabled': True, 'action': 'rewrite',
                                    # For every request to the host, so a caller can never supply these headers itself.
                                    'expression': f'(http.host eq "{host}")',
                                    'action_parameters': {'headers': {'x-lonevoyager-fingerprint': {'operation': 'set', 'expression': 'cf.tls_client_auth.cert_fingerprint_sha256'},
                                                                      'x-lonevoyager-verified': {'operation': 'set', 'expression': 'to_string(cf.tls_client_auth.cert_verified)'},
                                                                      'x-lonevoyager-edge': {'operation': 'set', 'value': edge}}}}),
]
sets = {p: api('GET', f'/zones/{zone}/rulesets/phases/{p}/entrypoint', missing_ok=True) for p, _ in RULES}
hosts = api('GET', f'/zones/{zone}/certificate_authorities/hostname_associations')['hostnames']
tunnel = next(iter(api('GET', f'/accounts/{account}/cfd_tunnel?is_deleted=false&name=lonevoyager')), None)
dns = api('GET', f'/zones/{zone}/dns_records?name={host}')
known = {c['fingerprint_sha256'].lower(): c for c in api('GET', f'/zones/{zone}/client_certificates?per_page=50')}
find = lambda p, ref: next((r for r in (sets[p] or {}).get('rules', []) if r.get('ref') == ref), None)

print(f'host         {host}: ' + (', '.join(f"{d['type']} {d['content']}" for d in dns) or 'no DNS record yet'))
for c in certs: print(f"certificate  {known[c]['common_name']}, {known[c]['status']}, expires {known[c]['expires_on'][:10]}" if c in known else f'certificate  {c[:12]}… is NOT issued by this zone')
print(f"certificate checks are on for  {', '.join(hosts)}" + ('' if host in hosts else f'  (adding {host})'))
for p, rule in RULES: print(f"{p}: {len((sets[p] or {}).get('rules', []))} rules, {rule['ref']} " + ('is there' if find(p, rule['ref']) else 'to be added'))
print('tunnel       ' + (tunnel['id'] if tunnel else 'to be created'))
if any(c not in known or known[c]['status'] != 'active' for c in certs): sys.exit('a listed certificate is not active')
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
if not tunnel: tunnel = api('POST', f'/accounts/{account}/cfd_tunnel', {'name': 'lonevoyager', 'config_src': 'cloudflare', 'tunnel_secret': base64.b64encode(secrets.token_bytes(32)).decode()})
api('PUT', f"/accounts/{account}/cfd_tunnel/{tunnel['id']}/configurations", {'config': {'ingress': [{'hostname': host, 'service': f"http://127.0.0.1:{env.get('LONEVOYAGER_PORT', '8790')}"}, {'service': 'http_status:404'}]}})
with os.fdopen(os.open('/etc/lonevoyager/tunnel.env', os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), 'w') as f: f.write('TUNNEL_TOKEN=' + api('GET', f"/accounts/{account}/cfd_tunnel/{tunnel['id']}/token") + '\n')
check = api('GET', f'/zones/{zone}/rulesets/phases/http_request_firewall_custom/entrypoint')
if not any(r.get('ref') == 'lonevoyager_require_certificate' and r['enabled'] and host in r['expression'] for r in check['rules']): sys.exit('the certificate rule is not in force; no DNS record was made')
if not dns: api('POST', f'/zones/{zone}/dns_records', {'type': 'CNAME', 'name': host, 'content': tunnel['id'] + '.cfargotunnel.com', 'proxied': True, 'comment': 'lonevoyager'})
text = re.sub(r'^LONEVOYAGER_EDGE_SHA256=.*$', 'LONEVOYAGER_EDGE_SHA256=' + hashlib.sha256(edge.encode()).hexdigest(), open(ENV).read(), flags=re.M)
with open(ENV, 'w') as f: f.write(text)
print('applied; now: systemctl restart lonevoyager lonevoyager-tunnel')
