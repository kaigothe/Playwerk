# Security policy

Playwerk handles passwords, vault keys and SSH access to servers, so a security problem is taken seriously.

## Report a vulnerability

**Please do not open a public issue.** Use the private reporting of this repository: on GitHub, "Security" → "Report a vulnerability" ([how it works](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability)).

Please include: what you found, how to reproduce it (version, system, steps), and what an attacker could do with it. A proof of concept helps, but is not required.

What to expect:

- an answer within **7 days** saying that the report was received
- a first assessment within **14 days**
- a fix and a published advisory, with credit if you want it, once a fixed version is available; we ask you to keep the details private until then

## Which versions are fixed

While Playwerk is below 1.0, only the latest release gets security fixes. After 1.0, the latest minor version does.

## What counts

Examples of what we want to hear about: a way to read or leak a vault password or a decrypted vault value; a way to make the app run a command or write a file that the user did not ask for (for example through a crafted project, inventory or `.playwerk/project.json`); a bypass of the window's sandbox or of the IPC input checks; a secret that ends up in a log, a recording or the run history.

What does not count: a problem that needs access to the user's own account and files anyway; the behaviour of Ansible itself (report that to the Ansible project).

## How the app protects itself

The rules the app follows (sandboxed windows, context isolation, a strict Content-Security-Policy, the vault password never in a file, a command line or a log) are in [docs/DECISIONS.md](docs/DECISIONS.md).
