# Shared by the milestone 0 probes. Source it; do not run it.
# These probes run only in the Chainguard VM.
U=taster
H=/home/$U
W=/var/tmp/probe        # on disk; /tmp is held in memory
LOGS=/root/taster-logs  # only root can read the traces

# "?" makes strace skip calls that do not exist on this CPU (arm64 has no open).
CALLS='?open,?openat,?openat2,?execve,?connect,?sendto,?sendmsg,?sendmmsg,?rename,?renameat,?renameat2,?link,?linkat,?symlink,?symlinkat,?io_uring_setup'

setup() {
  adduser -D "$U" || { echo "RESULT adduser=FAILED"; exit 1; }
  mkdir -p "$W" "$LOGS"
  chmod 700 "$LOGS"
  chown "$U" "$W"
  [ "$(plain id -un)" = "$U" ] || { echo "RESULT plain_user=FAILED"; exit 1; }
  echo "RESULT arch=$(uname -m) node=$(node -v) npm=$(npm -v) strace=$(strace -V | head -1)"
}

# A clean environment, without CI or CG_*. The certificate variable must stay,
# because the VM presents its own HTTPS certificate.
clean_env() {
  env -i PATH="$PATH" HOME="$H" USER="$U" LOGNAME="$U" \
    NODE_EXTRA_CA_CERTS="$NODE_EXTRA_CA_CERTS" SSL_CERT_FILE="$SSL_CERT_FILE" "$@"
}

# watched LOG COMMAND...   run as the limited user under strace
watched() {
  log=$LOGS/$1.log; shift
  clean_env strace -f -y -s 256 $STRACE_EXTRA -u "$U" -e trace="$CALLS" -o "$log" "$@"
}

# plain COMMAND...   run as the limited user with no strace.
# Uses Node, because BusyBox su takes the command's flags as its own.
plain() {
  clean_env AS_UID="$(id -u "$U")" node -e '
    const [cmd, ...args] = process.argv.slice(1), id = Number(process.env.AS_UID);
    const user = process.getuid ? { uid: id, gid: id } : {};
    const r = require("child_process").spawnSync(cmd, args, { stdio: "inherit", ...user });
    process.exit(r.status ?? 1);' -- "$@"
}

now_ms() { node -p 'Date.now()'; }
