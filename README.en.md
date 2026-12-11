<p align="center">
  <img src="assets/logo/playwerk-lockup-light-bg.svg" alt="playwerk." width="360">
</p>

<p align="center">
  <b>The desktop app for Ansible that shows what reaches each server, and where it comes from.</b>
</p>

<p align="center">
  <a href="README.md">Deutsch</a> · <b>English</b>
</p>

<p align="center">
  <img src="docs/mockups/02-host-explorer.png" alt="Host Explorer: where does the value of nginx_port on web01 come from?" width="900">
</p>

> **Status:** v0.2.0 is out (editor, inventory, test & run, variable origin, secret scanner). Work on v0.3 ("On the server") is under way.
> The images in this README are **mockups** of the target design. The app differs in the details, and not everything is built yet: see [status per feature](#status-and-roadmap) below.
> The user interface is German first; it is built to be translated.

---

## What it is about

Anyone who maintains Ansible knows these questions:

- _"Why is web01 on port 8443 and not 8080?"_ Ansible has **22 precedence levels** in which variables override each other. The answer is buried somewhere between `defaults`, `group_vars`, `host_vars` and extra vars.
- _"What happens if I run this on production now?"_ `--check --diff` helps, but its output is long and hard to read.
- _"Is there a plaintext password somewhere in the repo?"_
- _"What was the module that restarts a service only when its config changed?"_
- _"Can I even reach the server, and why does the login fail?"_

Today each of these takes several terminals, `grep`, the Ansible docs and experience. **Playwerk answers them in one window**, right next to the YAML.

Playwerk does not replace Ansible. It is a user interface **on top of** your existing Ansible project: you keep working in your Git repo with your YAML files, and Playwerk makes visible what happens in them.

## What admins get out of it

| Day to day                                                | With Playwerk                                                                                           |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `grep` through many files to find where a variable is set | For each server, every variable with its **winner, source (file and line)** and the values it overrides |
| Read and compare `ansible-inventory --host` output        | **Live values** from Ansible right next to the values from the files, differences highlighted           |
| Long `--check --diff` output in the terminal              | **Task × host table** (ok, would change, failed) and a diff per file                                    |
| Running on production by accident                         | **Colour-coded environments**; on production you see a preview first, then type the environment's name  |
| Committing a password by mistake                          | **Secret scanner** finds it, moves it into the vault with one click, and a Git hook stops the commit    |
| Cryptic SSH errors                                        | **Connection test** explaining the cause in plain language, with a fix                                  |
| Looking up module names and parameters                    | **Hover help in the editor** from `ansible-doc`; soon module search in plain language                   |
| Undocumented variables nobody understands any more        | **Variable library** with descriptions written straight into the repo                                   |

In short: **less guesswork, fewer mistakes on production, faster onboarding.** That helps experienced admins with many servers as much as people who are just learning Ansible.

## Tour

### An editor that understands Ansible · ✅ v0.1 / v0.2

<img src="docs/mockups/01-editor.png" alt="Editor with hover help, Markdown docs and variable values" width="900">

- **Hover help** for every module and parameter, offline too (from `ansible-doc`)
- **Docs in the code:** comments starting with `#|` are Markdown and are rendered above the task
- **Values inline:** next to `{{ nginx_port }}` you see which value applies to the selected server and which file it comes from
- Lint findings, completion, jump to roles and includes, Git status in the project tree

### Host Explorer: what reaches this server? · ✅ v0.2

<img src="docs/mockups/02-host-explorer.png" alt="Host Explorer with origin graph" width="900">

The core of the app. For one server, Playwerk shows all sources in Ansible's order, which definition wins and which ones are overridden. One click takes you to the line in the editor. With **"Live"**, Playwerk asks Ansible itself and compares its values with the files. Vault values stay hidden until you choose to reveal them.

### Inventory manager with terminal · ✅ v0.1 · 🚧 terminal, system info in v0.3

<img src="docs/mockups/07-inventar.png" alt="Inventory manager with connection test, system info and terminal" width="900">

- Add, edit and move servers and groups, with a **diff preview** (comments and order in the YAML are kept)
- **Connection test** for one server, a group or all of them: reachable, SSH login, Python, sudo
- **Terminal per server** (optionally recorded), marked red on production
- System info and load over the last 24 hours (in progress)

### Test & run · ✅ v0.1

<img src="docs/mockups/04-testen-ausfuehren.png" alt="Test and run with task-host matrix and diff" width="900">

`ansible-lint`, syntax check, `--check --diff` and a real run with one click. Results as a task × host matrix, errors with an explanation and a jump into the file, diffs of changed files, cancel at any time. The vault is unlocked through the system keychain; the password never appears in a file or a log.

### Safe on production · ✅ v0.2

<img src="docs/mockups/08-run-bestaetigen.png" alt="Confirmation dialog before a run on production" width="900">

Every environment has a colour and a protection level. Before a run on a protected environment, Playwerk shows **what will change** (from the check), which services will restart and where the check already fails. Only after you type the environment's name does the run start.

### Secret scanner · ✅ v0.2

<img src="docs/mockups/09-secret-scanner.png" alt="Secret scanner suggesting to move a password into the vault" width="900">

Finds passwords, access keys and private keys in plaintext. One click moves the value into the vault file or encrypts it inline (`!vault`). A `pre-commit` hook keeps new secrets out of the repo.

### Variable library · ✅ v0.2

<img src="docs/mockups/05-variablen.png" alt="Variable library with descriptions, types and usages" width="900">

All variables of the project with description, type, definitions and usages. Undocumented and unused ones stand out at once. Descriptions are written to the role's `meta/argument_specs.yml` or to `docs/variables.yml`, so they live in the repo, not in the app.

### What is coming

| Screen                                                     | What it gives you                                                                                                                               | Version       |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| <img src="docs/mockups/06-module.png" width="280">         | **Module explorer:** type "what do you want to do?" and get matching modules with the reason why. The AI search runs locally and offline.       | 🗺 v0.3        |
| <img src="docs/mockups/11-template.png" width="280">       | **Template preview & Jinja playground:** render a `.j2` file for a real server, with a diff against another server; try Jinja expressions live. | 🗺 v0.3        |
| <img src="docs/mockups/12-befehlspalette.png" width="280"> | **Command palette (Ctrl+K) & learning mode:** everything from the keyboard; explanations of Ansible concepts right at the code.                 | 🗺 v0.3 / v1.0 |
| <img src="docs/mockups/03-baukasten.png" width="280">      | **Building blocks:** put playbooks together by clicking. Blocks and YAML stay in sync; comments and order are kept.                             | 🗺 v0.4        |
| <img src="docs/mockups/10-drift.png" width="280">          | **Drift & host comparison:** which servers differ from the desired state (e.g. a config edited by hand)? Compare two servers side by side.      | 🗺 v0.4        |
| <img src="docs/mockups/13-aufraeumen.png" width="280">     | **Clean-up & docs:** find unused variables, handlers, templates and roles; generate a README or HTML docs from the project.                     | 🗺 v1.0        |
| <img src="docs/mockups/14-role-assistent.png" width="280"> | **Role wizard:** create a new role step by step, with variable docs and tests.                                                                  | 🗺 v1.0        |

## Principles

- **Ansible computes, Playwerk displays.** Values, checks and runs always come from `ansible-core`, never from a re-implementation.
- **Your repo stays the single source of truth.** Everything project-related lives in the YAML or in `.playwerk/project.json`. The app keeps nothing important to itself.
- **No agent on the servers.** Playwerk uses SSH, just like Ansible.
- **Offline and local.** No cloud, no account. Even the AI search runs on your machine.
- **Secrets stay secret.** Vault passwords never end up in a file, a command-line argument or a log.
- **Runs on an ordinary laptop.** Target: at most 1.5 GB of RAM for everything.

## Who is it for?

- **Admins with many servers** who want to see quickly which value applies where and what a run will change
- **Teams** where not everyone knows every role, and new colleagues getting to know an existing project
- **People learning Ansible** who want help without doing everything in the terminal

## Status and roadmap

| Version | Theme                   | Contents                                                                                                                      | Status         |
| ------- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------- | -------------- |
| v0.1    | Ready for work          | Editor with hover, project explorer + Git, inventory, connection test, vault, test & run                                      | ✅ done        |
| v0.2    | Where does it come from | Host Explorer (static + live), variable library, `#\|` docs, colour-coded environments, run confirmation, secret scanner      | ✅ done        |
| v0.3    | On the server           | Terminal + recording, system info + load, module explorer with AI search, template preview, Jinja playground, command palette | 🚧 in progress |
| v0.4    | Click instead of type   | Building blocks, custom snippets, run history, drift + host comparison                                                        | 🗺 planned      |
| v1.0    | Open-source release     | Clean-up report, docs export, role wizard, learning mode, signed packages                                                     | 🗺 planned      |

All changes: [CHANGELOG.md](CHANGELOG.md) · Detailed roadmap: [docs/ROADMAP.md](docs/ROADMAP.md) · Implementation plan: [docs/plan/](docs/plan/README.md) · Decisions: [docs/DECISIONS.md](docs/DECISIONS.md) (the project docs are in German)

## Try it

There are no installers yet (planned for v1.0). Until then, Playwerk runs from source.

**Requirements**

- Node.js 24 or later
- Ansible (`ansible-core`): installed directly on Linux and macOS, inside WSL2 on Windows. Playwerk does not ship Ansible; it uses your existing installation and helps you set it up.
- Optional: `ansible-lint` for linting

**Start**

```bash
git clone https://github.com/kaigothe/Playwerk.git
cd Playwerk
npm install
npm run dev
```

Then open a folder containing an Ansible project (via the dialog or by drag and drop).

**Platforms:** macOS and Linux are used daily and tested in CI. Windows with WSL2 is built but not yet tested on real hardware.

## Documentation and contributing

- User docs (German for now): [installation](docs/user/installation.md) · [getting started](docs/user/getting-started.md) · [`.playwerk/project.json`](docs/user/project-json.md) · [`#|` comments](docs/user/doc-comments.md)
- Developer docs (German for now): [architecture](docs/dev/architecture.md) · [Ansible bridge](docs/dev/ansible-bridge.md) · [callback plugin](docs/dev/callback-plugin.md) · [IPC contract](docs/dev/ipc.md)
- Contributing: [CONTRIBUTING.md](CONTRIBUTING.md) (commits need a `Signed-off-by` line, DCO) · [Code of Conduct](CODE_OF_CONDUCT.md) · report vulnerabilities privately: [SECURITY.md](SECURITY.md)

## Development

```bash
npm run typecheck   # type-check TypeScript
npm run lint        # ESLint
npm test            # unit tests (Vitest)
npm run test:e2e    # end-to-end tests (Playwright with Electron)
```

Tech stack: Electron · electron-vite · React · TypeScript · shadcn/ui · Monaco · React Flow + ELK · xterm.js · ssh2 · Transformers.js

## License

Apache-2.0, see [LICENSE](LICENSE).

Ansible® is a registered trademark of Red Hat, Inc. Playwerk is an independent project and is not affiliated with Red Hat.
