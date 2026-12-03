# SSH test host based on Debian. Build with PYTHON=0 for a host without Python.
FROM debian:13-slim
ARG PYTHON=1
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssh-server sudo zsh \
 && if [ "$PYTHON" = "1" ]; then apt-get install -y --no-install-recommends python3; fi \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /run/sshd
COPY setup-user.sh entrypoint.sh /usr/local/bin/
RUN sh /usr/local/bin/setup-user.sh
EXPOSE 22
# Healthy once sshd listens on port 22 (0x0016, state 0A = LISTEN); needs no extra tools.
HEALTHCHECK --interval=2s --timeout=2s --retries=30 \
  CMD grep -Eqs ':0016 [0-9A-F]+:[0-9A-F]{4} 0A' /proc/net/tcp /proc/net/tcp6
ENTRYPOINT ["sh", "/usr/local/bin/entrypoint.sh"]
