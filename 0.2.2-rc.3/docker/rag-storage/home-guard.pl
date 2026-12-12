# Reserve the private mount name in the workload's view. This process has no
# network, writer credentials, or access to the volume containing originals.
use strict;
use warnings;
use Fcntl qw(:DEFAULT :mode O_DIRECTORY O_NOFOLLOW);

my $homes = '/workspaces';
my $state = '/guard-state';
my $immutable = 0x10;
my $uuid = qr/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/;
umask(077);

sub directory {
    my ($path) = @_;
    my $fd;
    return unless sysopen($fd, $path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
    return $fd;
}
sub entries {
    my ($fd) = @_;
    opendir(my $dir, '/proc/self/fd/' . fileno($fd)) or die "cannot enumerate directory";
    my @names = grep { $_ ne '.' && $_ ne '..' } readdir($dir);
    closedir($dir);
    return @names;
}
sub flags {
    my ($fd, $set) = @_;
    # Linux FS_IOC_GETFLAGS/SETFLAGS on the supported 64-bit SSH hosts.
    my $bits = pack('L!', defined($set) ? $set : 0);
    ioctl($fd, defined($set) ? 0x40086602 : 0x80086601, $bits) or die "cannot access directory flags: $!";
    return unpack('L!', $bits);
}
sub update_guard {
    my ($fd, $retired) = @_;
    my @parent = stat($fd);
    return unless $parent[4] != 0 && ($parent[2] & 07777) == 0700;
    my $path = '/proc/self/fd/' . fileno($fd) . '/.rag';
    my $receipt = "$state/home-$parent[0]-$parent[1]";
    # Remember the empty slot before creating it, so a process stop between
    # mkdir and the inode receipt can be recovered without adopting user data.
    my $intent = "$state/new-$parent[0]-$parent[1]";
    if (!$retired && !lstat($path)) {
        sysopen(my $m, $intent, O_CREAT | O_WRONLY | O_NOFOLLOW, 0600) or die "cannot reserve guard";
        close($m);
        mkdir($path, 0000);
    }
    my $guard = directory($path) or return;
    my @g = stat($guard);
    return unless $g[4] == 0 && ($g[2] & 07777) == 0;
    my $token = "$state/$g[0]-$g[1]";
    if (!$retired && -f $intent && !entries($guard)) {
        # Publish the inode receipt before sealing. Retry can finish both steps.
        sysopen(my $marker, $token, O_CREAT | O_WRONLY | O_NOFOLLOW, 0600) or die "guard receipt unavailable";
        close($marker) or die "guard receipt failed";
        unlink($intent);
    }
    return unless -f $token;
    my $bits = flags($guard);
    return if !$retired && ($bits & $immutable) && -f $receipt;
    return if entries($guard);
    my @named = lstat($path);
    return unless @named && $named[0] == $g[0] && $named[1] == $g[1];
    if ($retired) {
        flags($guard, $bits & ~$immutable) if $bits & $immutable;
        if (rmdir($path)) { unlink($token); unlink($receipt); }
    } else {
        flags($guard, $bits | $immutable) unless $bits & $immutable;
        open(my $ack, '>', "$receipt.tmp") or die "cannot publish guard";
        print $ack "$g[0]:$g[1]\n";
        close($ack) or die "guard state unavailable";
        rename("$receipt.tmp", $receipt) or die "cannot publish guard";
    }
}
sub sweep {
    my $root = directory($homes) or die "workspaces volume unavailable";
    my $rootfd = '/proc/self/fd/' . fileno($root);
    for my $name (entries($root)) {
        next unless $name =~ /\A[a-z0-9][a-z0-9_.-]{2,63}\z/ && $name ne 'root';
        my $fd = directory("$rootfd/$name") or next;
        update_guard($fd, 0);
    }
    # A workspace archive moves a member's home before purging it. Release
    # only this guard's recorded empty inode inside the retired account tree.
    my $retired = directory("$rootfd/.dsh-retired") or return;
    for my $job (entries($retired)) {
        next unless $job =~ /\A($uuid)-[1-9][0-9]*\z/;
        my $owner = $1;
        next unless directory('/proc/self/fd/' . fileno($retired) . '/' . $owner . '.deleted');
        my $j = directory('/proc/self/fd/' . fileno($retired) . '/' . $job) or next;
        for my $account (entries($j)) {
            next unless $account eq $owner;
            my $fd = directory('/proc/self/fd/' . fileno($j) . '/' . $account) or next;
            update_guard($fd, 1);
        }
    }
}
while (1) {
    sweep();
    if (!-e "$state/enabled") {
        sysopen(my $m, "$state/enabled", O_CREAT | O_WRONLY | O_NOFOLLOW, 0644) or die "guard unavailable";
        close($m);
    }
    sleep(3);
}
