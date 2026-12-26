/** This lock is shared by managed Linux-account preparation, archive and cleanup. */
export const managedAccountsLock = [
  'lock_dir=/run/dsh-workspace-members',
  '[ ! -L /run ] && [ "$(/usr/bin/realpath -e -- /run)" = /run ] && [ "$(/usr/bin/stat -c "%u" -- /run)" = 0 ] || exit 20',
  'run_mode=$(/usr/bin/stat -c "%a" -- /run)',
  '[ "$(( 0$run_mode & 022 ))" = 0 ] || exit 20',
  '[ ! -L "$lock_dir" ] || exit 20',
  'if [ ! -e "$lock_dir" ]; then /usr/bin/mkdir -m 0700 -- "$lock_dir" || [ -d "$lock_dir" ]; fi',
  '[ -d "$lock_dir" ] && [ "$(/usr/bin/realpath -e -- "$lock_dir")" = "$lock_dir" ] || exit 20',
  '[ "$(/usr/bin/stat -c "%u:%a" -- "$lock_dir")" = 0:700 ] || exit 20',
  'lock_file="$lock_dir/accounts.lock"',
  '[ ! -L "$lock_file" ] || exit 20',
  'if [ -e "$lock_file" ]; then [ -f "$lock_file" ] && [ "$(/usr/bin/stat -c "%u:%a" -- "$lock_file")" = 0:600 ] || exit 20; fi',
  'umask 077',
  'exec 9<>"$lock_file"',
  '/usr/bin/flock -x 9',
  // Debian images with durable identities own allocation and retirement.
  // External execution hosts keep their native account database.
  'manager=/usr/local/sbin/dsh-accounts',
  'if [ ! -e "$manager" ] && [ ! -e /var/lib/dsh/accounts/identities.json ]; then manager=; fi',
] as const

/** The staging tree and durable UUID markers live on the managed home filesystem. */
export const managedHomeRetirementRoot = '/home/.dsh-retired'
