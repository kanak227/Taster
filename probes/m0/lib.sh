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
  echo "RESULT plain_user=$(plain id -un)"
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

# plain COMMAND...   run as the limited user with no strace
plain() { clean_env su -s /bin/sh -c 'exec "$@"' "$U" sh "$@"; }

now_ms() { node -p 'Date.now()'; }
