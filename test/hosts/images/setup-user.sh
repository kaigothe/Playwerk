#!/bin/sh
# Creates the test user "playwerk": key-only SSH login, passwordless sudo.
set -eu
useradd --create-home --shell /bin/bash playwerk
# '*' = no password, but not locked: public-key login works on every distro.
usermod -p '*' playwerk
echo 'playwerk ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/playwerk
chmod 440 /etc/sudoers.d/playwerk
mkdir -p /etc/ssh/sshd_config.d
cat > /etc/ssh/sshd_config.d/10-playwerk-test.conf <<'CONF'
PasswordAuthentication no
PermitRootLogin no
PubkeyAuthentication yes
CONF
