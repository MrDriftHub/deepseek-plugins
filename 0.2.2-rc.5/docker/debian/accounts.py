#!/usr/bin/python3 -I
"""Debian execution host. Only DSH identities, not the system passwd database, survive replacement."""
import fcntl
import hashlib
import grp
import json
import os
from pathlib import Path
import pwd
import re
import stat
import subprocess
import sys
import tempfile

STATE = Path('/var/lib/dsh')
DB = STATE / 'accounts/identities.json'
HOST = STATE / 'ssh/ssh_host_ed25519_key'
MEMBER = STATE / 'authorized/member.pub'
KEYS = Path('/etc/ssh/dsh-authorized-keys')
LOGIN = Path('/run/ssh-login')
NAME = re.compile(r'u_[0-9a-f]{12}')
HOME = re.compile(r'/home/[a-z0-9][a-z0-9_.-]{2,63}')


def require(ok, message):
    if not ok:
        raise SystemExit('dsh-accounts: ' + message)


def directory(path, mode=0o700):
    require(path.resolve() == path, f'unsafe directory {path}')
    path.mkdir(mode=mode, exist_ok=True)
    s = path.lstat()
    require(stat.S_ISDIR(s.st_mode) and s.st_uid == 0 and not s.st_mode & 0o022,
            f'expected protected root directory {path}')
    path.chmod(mode)


def read(path, private=False):
    s = path.lstat()
    require(stat.S_ISREG(s.st_mode) and s.st_nlink == 1 and s.st_uid == 0
            and not s.st_mode & (0o077 if private else 0o022), f'unsafe file {path}')
    return path.read_bytes()


def write(path, data, mode=0o600):
    # Replace on the same filesystem. A successful account operation must survive SIGKILL.
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(data)
        f.flush()
        os.fchmod(f.fileno(), mode)
        os.fsync(f.fileno())
    os.replace(f.name, path)
    fd = os.open(path.parent, os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def command(*args):
    return subprocess.check_output(args, stdin=subprocess.DEVNULL)


def fingerprints(path, single=False):
    # Inspect each key, including options-prefixed entries in an existing authorized_keys.
    data = path.read_bytes()
    lines = [line for line in data.splitlines() if line.strip() and not line.lstrip().startswith(b'#')]
    if not lines and not single:
        return set()
    keys = command('/usr/bin/ssh-keygen', '-E', 'sha256', '-lf', path).splitlines()
    require(len(keys) == len(lines) and (not single or len(keys) == 1), f'invalid login key {path}')
    return {row.split()[1] for row in keys}


def check_host():
    private = read(HOST, True)
    public = read(HOST.with_suffix('.pub')).split()[:2]
    require(private and public and public[0] == b'ssh-ed25519'
            and command('/usr/bin/ssh-keygen', '-y', '-P', '', '-f', HOST).split()[:2] == public,
            'host key pair mismatch')
    return public[1].decode('ascii')


def validate(db):
    users = db['users']
    require(type(db['next']) is int and 1000 <= db['next'] <= 60001, 'invalid account counter')
    for field in ('uid', 'gid', 'home'):
        require(len({r[field] for r in users.values()}) == len(users), f'duplicate {field}')
    for name, r in users.items():
        require(NAME.fullmatch(name) and HOME.fullmatch(r['home']) and r['home'] != '/home/root'
                and all(type(n) is int and 1000 <= n < db['next'] for n in (r['uid'], r['gid']))
                and r['status'] in ('pending', 'active', 'archiving', 'retiring'), 'invalid member record')


def save(db):
    validate(db)
    write(DB, (json.dumps(db, sort_keys=True) + '\n').encode())


def lookup(fn, key):
    try:
        return fn(key)
    except KeyError:
        return None


def check_identity(name, r):
    user, group = lookup(pwd.getpwnam, name), lookup(grp.getgrnam, name)
    require((not user or (user.pw_uid, user.pw_gid, user.pw_dir, user.pw_shell) ==
             (r['uid'], r['gid'], r['home'], '/bin/sh'))
            and (not group or group.gr_gid == r['gid'])
            and lookup(pwd.getpwuid, r['uid']) == user and lookup(grp.getgrgid, r['gid']) == group,
            f'conflicting local identity {name}')
    return user, group


def check_home(r):
    home = Path(r['home'])
    s = home.lstat()
    require(stat.S_ISDIR(s.st_mode) and (s.st_uid, s.st_gid, stat.S_IMODE(s.st_mode)) ==
            (r['uid'], r['gid'], 0o700), f'home ownership or mode mismatch {home}')


def realize(name, r):
    user, group = check_identity(name, r)
    if not group:
        command('/usr/sbin/groupadd', '-g', str(r['gid']), name)
    if not user:
        command('/usr/sbin/useradd', '-M', '-N', '-u', str(r['uid']), '-g', str(r['gid']),
                '-d', r['home'], '-s', '/bin/sh', name)
    require(all(check_identity(name, r)), 'failed to restore member')


def publish(name, r):
    check_home(r)
    key = KEYS / name
    raw = read(MEMBER)
    require(raw and read(Path('/etc/dsh/member.pub')) == raw, 'member key mismatch')
    if os.path.lexists(key):
        require(read(key) == raw and stat.S_IMODE(key.stat().st_mode) == 0o644, 'unexpected authorization')
    else:
        write(key, raw, 0o644)


def retire(db, name, r):
    require(not os.path.lexists(r['home']), 'home must be archived before retirement')
    user, group = check_identity(name, r)
    r['status'] = 'retiring'
    save(db)
    (KEYS / name).unlink(missing_ok=True)
    if user:
        command('/usr/sbin/userdel', '--', name)
    if group and lookup(grp.getgrnam, name):
        command('/usr/sbin/groupdel', '--', name)
    del db['users'][name]
    save(db)  # next stays above previously assigned IDs


def change(db, action, name, home):
    require(NAME.fullmatch(name) and HOME.fullmatch(home) and home != '/home/root', 'invalid identity')
    users = db['users']
    if action == 'prepare' and name not in users:
        require(not os.path.lexists(home) and not lookup(pwd.getpwnam, name)
                and not lookup(grp.getgrnam, name) and not os.path.lexists(KEYS / name),
                'unregistered home, user or key')
        n = db['next']
        while n <= 60000 and (lookup(pwd.getpwuid, n) or lookup(grp.getgrgid, n)):
            n += 1
        require(n <= 60000, 'no available user IDs')
        users[name] = dict(uid=n, gid=n, home=home, status='pending')
        db['next'] = n + 1
        save(db)
    r = users.get(name)
    require(r and r['home'] == home, 'member mapping mismatch')
    if action == 'suspend':
        require(all(check_identity(name, r)) and r['status'] != 'retiring', 'invalid member')
        check_home(r)
        r['status'] = 'archiving'
        save(db)
        (KEYS / name).unlink(missing_ok=True)
        return
    if action in ('retire', 'discard-pending'):
        expected = 'archiving' if action == 'retire' else 'pending'
        require(r['status'] in (expected, 'retiring'), 'unexpected retirement state')
        return retire(db, name, r)
    require(r['status'] in ('pending', 'active'), 'account is retiring')
    if r['status'] == 'active' or os.path.lexists(home):
        check_home(r)
    if action == 'prepare':
        return realize(name, r)
    require(action == 'authorize' and all(check_identity(name, r)), 'missing member')
    check_home(r)
    require(read(MEMBER) == read(Path('/etc/dsh/member.pub')), 'member key mismatch')
    if r['status'] == 'pending':
        r['status'] = 'active'
        save(db)
    publish(name, r)


def initialize():
    # An empty state volume may only be paired with a fresh installation.
    require(not any(p for p in STATE.iterdir() if p.name != 'lost+found'), 'incomplete state volume')
    require(not any(p.lstat().st_uid != 0 or p.name == '.dsh-retired' for p in Path('/home').iterdir()),
            'existing homes require account import')
    for name in ('accounts', 'ssh', 'authorized'):
        directory(STATE / name)
    command('/usr/bin/ssh-keygen', '-q', '-t', 'ed25519', '-N', '', '-f', HOST)
    save(dict(next=1000, users={}, host=check_host(), member=None))


def boot(db):
    require(check_host() == db['host'], 'host identity changed')
    # Retain the standard public fingerprint command. The private key never leaves the state volume.
    write(Path('/etc/ssh/ssh_host_ed25519_key.pub'), read(HOST.with_suffix('.pub')), 0o644)
    supplied = LOGIN / 'member'
    if db['member'] is None:
        require(not db['users'], 'missing member pin')
        if supplied.is_file():
            fingerprints(supplied, single=True)
            write(MEMBER, supplied.read_bytes())
            db['member'] = hashlib.sha256(read(MEMBER)).hexdigest()
            save(db)
    member_keys = set()
    if db['member'] is not None:
        key = read(MEMBER)
        require(hashlib.sha256(key).hexdigest() == db['member'], 'member key changed')
        require(not supplied.is_file() or supplied.read_bytes() == key, 'member key mismatch')
        member_keys = fingerprints(MEMBER, single=True)
        write(Path('/etc/dsh/member.pub'), key, 0o644)
    root = STATE / 'authorized/root'
    admin = LOGIN / 'root'
    for source in (admin, root, Path('/root/.ssh/authorized_keys')):
        if source.is_file():
            require(not member_keys.intersection(fingerprints(source, source == admin)), 'duplicate login keys')
    runtime = Path('/run/sshd/authorized/root')
    if admin.is_file():
        directory(runtime.parent)
        write(runtime, admin.read_bytes())
    else:
        runtime.unlink(missing_ok=True)
    if root.exists():
        write(KEYS / 'root', read(root), 0o644)
    users = db['users']
    # An older Web client must not silently leave credentials outside the registry.
    for entry in pwd.getpwall():
        require(not NAME.fullmatch(entry.pw_name) or entry.pw_name in users, 'unregistered member')
    for path in Path('/home').iterdir():
        if path.lstat().st_uid != 0:
            require(any(r['home'] == str(path) for r in users.values()), 'unregistered home in /home')
    for name, r in list(users.items()):
        if r['status'] == 'retiring':
            retire(db, name, r)
            continue
        realize(name, r)
        if r['status'] == 'active':
            publish(name, r)
        else:
            (KEYS / name).unlink(missing_ok=True)


def main(args):
    require(os.geteuid() == 0, 'root required')
    os.umask(0o077)
    directory(STATE)
    lock = os.open(STATE, os.O_DIRECTORY)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if args == ['boot'] and not DB.exists():
            initialize()
        for path in (DB.parent, HOST.parent, MEMBER.parent):
            require(path.is_dir(), 'incomplete state volume')
            directory(path)
        db = json.loads(read(DB, True))
        validate(db)
        if args == ['boot']:
            boot(db)
        else:
            change(db, *args)
    finally:
        os.close(lock)


if __name__ == '__main__':
    main(sys.argv[1:])
