#!/bin/sh
# Installs the test public key (mounted at /keys) and runs sshd in the foreground.
set -eu
install -d -m 700 -o playwerk -g playwerk /home/playwerk/.ssh
install -m 600 -o playwerk -g playwerk /keys/id_ed25519.pub /home/playwerk/.ssh/authorized_keys
ssh-keygen -A >/dev/null
exec /usr/sbin/sshd -D -e
