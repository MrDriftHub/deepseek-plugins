#!/usr/bin/python3 -I
"""One-time, offline import from a stopped Debian execution host. Never called on boot."""
import hashlib
import os
from pathlib import Path
import runpy

state = runpy.run_path('/usr/local/sbin/dsh-accounts')
require, read, write = (state[name] for name in ('require', 'read', 'write'))
root, old = state['STATE'], Path('/old-etc')
os.umask(0o077)
require(os.geteuid() == 0 and old.is_dir(), 'mount the old /etc read-only at /old-etc')
for path in (old, old / 'ssh', old / 'dsh', Path('/home')):
    require(os.statvfs(path).f_flag & os.ST_RDONLY, f'read-only mount required: {path}')
require(root.is_mount() and not any(p.name != 'lost+found' for p in root.iterdir()), 'empty state volume required')


def rows(filename):
    return [line.split(':') for line in read(old / filename).decode().splitlines()]


groups = {x[0]: int(x[2]) for x in rows('group')}
locked = {x[0] for x in rows('shadow') if x[1].startswith(('!', '*'))}
ssh, member = old / 'ssh', old / 'dsh/member.pub'
keys = ssh / 'dsh-authorized-keys'
public = read(member) if member.exists() else None
users = {}
for name, _, uid, gid, _, home, shell in rows('passwd'):
    if not state['NAME'].fullmatch(name):
        require(not (1000 <= int(uid) <= 60000), 'non-DSH users require explicit migration')
        continue
    require(name not in users and name in locked and groups.get(name) == int(gid) and shell == '/bin/sh',
            f'unsupported account: {name}')
    require(public and read(keys / name) == public, f'check member authorization: {name}')
    users[name] = dict(home=home, uid=int(uid), gid=int(gid), status='active')
db = dict(users=users, next=max([999] + [n for r in users.values() for n in (r['uid'], r['gid'])]) + 1,
          member=hashlib.sha256(public).hexdigest() if public else None)
state['validate'](db)
for name, record in users.items():
    state['check_home'](record)
    state['check_identity'](name, record)
for path in Path('/home').iterdir():
    require(not path.lstat().st_uid or any(r['home'] == str(path) for r in users.values()),
            'unregistered home in /home')
state['directory'](root)
for folder in ('accounts', 'ssh', 'authorized'):
    state['directory'](root / folder)
for ext in ('', '.pub'):
    src = ssh / ('ssh_host_ed25519_key' + ext)
    write(root / 'ssh' / src.name, read(src, not ext), 0o644 if ext else 0o600)
db['host'] = state['check_host']()
if public:
    state['fingerprints'](member, single=True)
    write(state['MEMBER'], public)
if (keys / 'root').exists():
    write(root / 'authorized/root', read(keys / 'root'))
state['save'](db)
print(f'Imported {len(users)} DSH accounts and the existing SSH host key')
