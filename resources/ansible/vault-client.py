#!/usr/bin/env python3
# Vault password client for Playwerk, used as `--vault-id <id>@<this script>`.
#
# Ansible runs this and reads the password from its standard output. The password is not in a
# file and not on a command line: the app serves it over a Unix socket in a private folder, whose
# path is in PLAYWERK_VAULT_SOCKET. Needs only the Python standard library.

import os
import socket
import sys


def main():
    vault_id = "default"
    args = sys.argv[1:]
    if "--vault-id" in args:
        position = args.index("--vault-id") + 1
        if position < len(args):
            vault_id = args[position]

    path = os.environ.get("PLAYWERK_VAULT_SOCKET")
    if not path:
        sys.stderr.write("playwerk vault client: PLAYWERK_VAULT_SOCKET is not set\n")
        return 2

    try:
        client = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        client.settimeout(10)
        client.connect(path)
        client.sendall((vault_id + "\n").encode("utf-8"))
        chunks = []
        while True:
            chunk = client.recv(4096)
            if not chunk:
                break
            chunks.append(chunk)
        client.close()
    except OSError as error:
        sys.stderr.write("playwerk vault client: could not reach the app (%s)\n" % error)
        return 2

    password = b"".join(chunks)
    if not password:
        sys.stderr.write("playwerk vault client: no password for the vault %r\n" % vault_id)
        return 2

    sys.stdout.buffer.write(password)
    sys.stdout.buffer.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
