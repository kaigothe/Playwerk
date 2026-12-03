# SSH test host based on Rocky Linux (RHEL family).
FROM rockylinux/rockylinux:10
RUN dnf install -y openssh-server sudo zsh python3 \
 && dnf clean all
COPY setup-user.sh entrypoint.sh /usr/local/bin/
RUN sh /usr/local/bin/setup-user.sh
EXPOSE 22
# Healthy once sshd listens on port 22 (0x0016, state 0A = LISTEN); needs no extra tools.
HEALTHCHECK --interval=2s --timeout=2s --retries=30 \
  CMD grep -Eqs ':0016 [0-9A-F]+:[0-9A-F]{4} 0A' /proc/net/tcp /proc/net/tcp6
ENTRYPOINT ["sh", "/usr/local/bin/entrypoint.sh"]
