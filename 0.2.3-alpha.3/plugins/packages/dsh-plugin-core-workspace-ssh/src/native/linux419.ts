// Only a fixed, non-interactive setup program runs on the admin transport.
// Verify the authenticated SSH login again before dropping all credentials.
export const enterAccount: string = String.raw`
import ctypes, errno, json, pwd, re, resource, seccomp, signal
libc = ctypes.CDLL(None, use_errno=True)
def check(ret, operation):
    if ret == -1:
        code = ctypes.get_errno()
        raise OSError(code, operation + ": " + os.strerror(code))

if os.geteuid() != 0: raise PermissionError("SSH bootstrap must run as root")
username, login, ids, cwd = sys.argv[1:5]
command = sys.argv[5:]
entry = pwd.getpwnam(username)
uid, gid = entry.pw_uid, entry.pw_gid
if (entry.pw_dir != login or ids != f"{uid}:{gid}" or pwd.getpwuid(uid).pw_name != username
        or not cwd.startswith("/") or os.path.normpath(cwd) != cwd):
    raise ValueError("SSH account identity mismatch")
if (not re.fullmatch(r"u_[0-9a-f]{12}", username) or uid < 1000 or gid < 1000
        or not re.fullmatch(r"/home/[a-z0-9][a-z0-9_.-]{2,63}", login) or login == "/home/root"):
    raise ValueError("unexpected member")
# Match the two account stores used by provisionMember. A missing or
# inconsistent record on a managed server must always fail closed.
database = "/var/lib/dsh/accounts/identities.json"
if os.path.lexists("/usr/local/sbin/dsh-accounts") or os.path.lexists(database):
    with open(database, "rb") as db:
        users = json.load(db)["users"]
        record = users.get(username)
    if not record or (record["status"],record["uid"],record["gid"],record["home"]) != ("active",uid,gid,login):
        raise PermissionError("inactive or mismatched SSH account")
else:
    def authorized(path):
        with open(path, "rb", opener=lambda p,flags: os.open(p,flags|os.O_NOFOLLOW|os.O_NONBLOCK)) as f:
            st = os.fstat(f.fileno())
            if not stat.S_ISREG(st.st_mode) or st.st_uid or st.st_mode & 0o022 or not 0 < st.st_size <= 16384:
                raise PermissionError("invalid SSH authorization")
            return f.read()
    if authorized("/etc/ssh/dsh-authorized-keys/"+username) != authorized("/etc/dsh/member.pub"):
        raise PermissionError("mismatched SSH authorization")


# A permissive home would expose its files to every other login. Refuse to
# start while the server's private account boundaries are inconsistent.
def private_home(path, owner, group):
    st = os.lstat(path)
    if not stat.S_ISDIR(st.st_mode) or (st.st_uid,st.st_gid,stat.S_IMODE(st.st_mode)) != (owner,group,0o700):
        raise PermissionError("invalid SSH account directory")
parent = os.lstat("/home")
if not stat.S_ISDIR(parent.st_mode) or parent.st_uid or parent.st_mode & 0o022:
    raise PermissionError("invalid SSH home parent")
private_home("/root",0,0)
private_home(login,uid,gid)
if os.path.lexists(database):
    for other, r in users.items():
        if other == username: continue
        if r["uid"] == uid or r["gid"] == gid or r["home"] == login:
            raise PermissionError("duplicate SSH identity")
        if r["status"] == "active": private_home(r["home"],r["uid"],r["gid"])
if not (cwd == login or cwd.startswith(login+"/")):
    raise PermissionError("working directory outside SSH home")
if os.isatty(0):
    if not re.fullmatch(r"/dev/pts/[0-9]+", os.ttyname(0)): raise ValueError("unexpected PTY")
    os.fchown(0,uid,-1)
    os.fchmod(0,0o600)
PR_SET_NO_NEW_PRIVS, PR_CAPBSET_DROP, PR_SET_SECUREBITS = 38, 24, 28
check(libc.prctl(PR_SET_NO_NEW_PRIVS,1,0,0,0), "no_new_privs")
with open("/proc/sys/kernel/cap_last_cap") as caps: last = int(caps.read())
for cap in range(last+1): check(libc.prctl(PR_CAPBSET_DROP,cap,0,0,0), "capability bounding set")
check(libc.prctl(PR_SET_SECUREBITS,3,0,0,0), "lock secure_noroot")
os.setgroups([])
os.setresgid(gid,gid,gid)
os.setresuid(uid,uid,uid)
header = (ctypes.c_uint32*2)(0x20080522,0)
check(libc.capset(header,(ctypes.c_uint32*6)()), "drop SSH capabilities")
if os.getresuid() != (uid,)*3 or os.getresgid() != (gid,)*3 or os.getgroups():
    raise PermissionError("SSH privilege drop failed")
# Changing UID clears the parent-death signal.
check(libc.prctl(1,signal.SIGKILL,0,0,0), "SSH parent death signal")
os.umask(0o077)
resource.setrlimit(resource.RLIMIT_CORE,(0,0))
soft,hard = resource.getrlimit(resource.RLIMIT_NPROC)
ceiling = min([256]+[n for n in (soft,hard) if n != resource.RLIM_INFINITY])
resource.setrlimit(resource.RLIMIT_NPROC,(ceiling,ceiling))
account = open_directory(login)
for parts in ((".cache",), (".config","libreoffice"), (".tmp",)):
    fd = os.dup(account)
    for part in parts:
        nxt = child(fd, part, True)
        os.close(fd)
        fd = nxt
        if os.fstat(fd).st_uid != uid: raise PermissionError("invalid application directory owner")
    pinned(fd,os.path.join(login,*parts))
    if parts == (".tmp",) and stat.S_IMODE(os.fstat(fd).st_mode) != 0o700:
        raise PermissionError("invalid private temporary directory")
    os.close(fd)
work = open_directory(cwd)
os.fchdir(work)
pinned(work,cwd)
term = os.environ.get("TERM","dumb")
zone = os.environ.get("TZ","Asia/Shanghai")
os.environ.clear()
os.environ.update(HOME=login,USER=username,LOGNAME=username,SHELL=entry.pw_shell,PWD=cwd,
                  PATH="/opt/python/bin:/usr/local/bin:/usr/bin:/bin",LANG="C.UTF-8",TZ=zone,TERM=term,TMPDIR=login+"/.tmp")
for item in os.listdir("/proc/self/fd"):
    fd = int(item)
    if fd > 2:
        try: os.close(fd)
        except OSError as exc:
            if exc.errno != errno.EBADF: raise
`

// Deny reconfiguration even in a descendant. Retain ordinary fork, threads,
// PTY, pipes and file operations. clone3 has no inspectable flags in seccomp.
export const accountFilter: string = String.raw`
for name in ("mount","umount2","pivot_root","chroot","unshare","setns","fsopen","fsconfig","fsmount","fspick",
             "open_tree","move_mount","mount_setattr","open_by_handle_at","process_vm_readv","pidfd_getfd","bpf"):
    f.add_rule(seccomp.ERRNO(errno.EPERM),name)
for bit in (0x20000,0x2000000,0x4000000,0x8000000,0x10000000,0x20000000,0x40000000):
    f.add_rule(seccomp.ERRNO(errno.EPERM),"clone",seccomp.Arg(0,seccomp.MASKED_EQ,bit,bit))
f.add_rule(seccomp.ERRNO(errno.ENOSYS),"clone3")
for request in (0x5412,0x541C):
    f.add_rule(seccomp.ERRNO(errno.EPERM),"ioctl",seccomp.Arg(1,seccomp.MASKED_EQ,0xffffffff,request))

for bit in (1,2,4,8,16,32):
    f.add_rule(seccomp.ERRNO(errno.EPERM),"umask",seccomp.Arg(0,seccomp.MASKED_EQ,bit,0))
for name in ("add_key","request_key","keyctl","perf_event_open","userfaultfd"):
    f.add_rule(seccomp.ERRNO(errno.EPERM),name)
`

export const verifyAccount: string = String.raw`
with open("/proc/self/status") as f:
    status = dict(line.split(":",1) for line in f if ":" in line)
if any(int(status[k],16) for k in ("CapEff","CapPrm","CapBnd","CapAmb","CapInh")) or int(status["NoNewPrivs"]) != 1 or int(status["Seccomp"]) != 2:
    raise PermissionError("SSH account privilege check failed")
os.execvp(command[0],command)
`
