# Contributing to Playwerk

Thank you for helping. Playwerk is a desktop app for Ansible; this page tells you how to build it, test it and send a change.

Questions and ideas are welcome as [issues](https://github.com/kaigothe/Playwerk/issues). For a larger change, open an issue first so that we can agree on the direction before you spend time on it.

By taking part you agree to the [Code of Conduct](CODE_OF_CONDUCT.md). A security problem does **not** belong in a public issue: see [SECURITY.md](SECURITY.md).

## Build it

You need Node.js 24 or newer. Ansible (`ansible-core`) must be installed for the tests that run it; `ansible-lint` is needed for the lint tests. Git is needed too.

```bash
git clone https://github.com/<you>/Playwerk.git
cd Playwerk
npm install
npm run dev        # starts the app
```

If the start stops with "Electron uninstall", see the troubleshooting in the [README](README.en.md#try-it).

## How the code is organised

| Folder              | What is there                                                                     |
| ------------------- | --------------------------------------------------------------------------------- |
| `src/main`          | Electron main process: Ansible, Git, files, vault, SSH, helper processes          |
| `src/renderer`      | The window: React, stores (zustand), views and components                         |
| `src/preload`       | The bridge that exposes the typed API to the window                               |
| `src/shared`        | Pure code and types used by both sides (parsers, models, the IPC contract)        |
| `resources/ansible` | The Ansible callback plugin and the vault client that ship with the app           |
| `test`              | Integration tests (real Ansible and Git), E2E tests (Playwright on the built app) |
| `docs`              | Decisions, plan, user and developer documentation                                 |

Details: [docs/dev/architecture.md](docs/dev/architecture.md). The decisions behind the design are in [docs/DECISIONS.md](docs/DECISIONS.md); the work plan is in [docs/plan/](docs/plan/README.md).

## Test it

```bash
npm run typecheck   # TypeScript (four projects)
npm run lint        # ESLint
npm run format:check
npm test            # unit and integration tests (Vitest)
npm run test:e2e    # builds the app and runs the Playwright tests (needs a display or xvfb)
```

A pull request must pass all of these; the CI runs them on macOS and Ubuntu. Please add a test with a change: a unit test next to the code for logic, an integration test in `test/integration` for something that runs Ansible or Git, an E2E test in `test/e2e` for something a person does in the window.

## Rules for the code

- TypeScript, strict. No `any` without a reason in a comment.
- No text in components: every visible text goes to `src/renderer/src/i18n/locales/de.json` **and** `en.json`.
- The window never touches the file system or starts a process. It asks the main process through the IPC contract (`src/shared/ipc/contract.ts`), and the main process checks every input.
- Ansible computes, Playwerk shows: values, checks and runs come from `ansible-core`, not from an imitation.
- A password or a vault value never goes into a file, a command line argument, a log or an error message.
- Formatting is Prettier's (`npm run format`).

## Commits and pull requests

- One topic per pull request, branched from `dev`; the pull request goes to `dev`.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/): `feat(scope): …`, `fix(scope): …`, `docs: …`, `test: …`, `chore: …`.
- Say in the description what changed and why, and how you tested it. Mention anything you chose not to do.

### Sign your commits

Playwerk uses the [Developer Certificate of Origin](https://developercertificate.org/) (DCO) instead of a contributor agreement. It says that you wrote the change or have the right to pass it on under the project's license (Apache-2.0). You confirm it by adding a `Signed-off-by` line to **every commit**:

```bash
git commit -s -m "fix(inventory): keep the comment above a moved host"
```

This adds `Signed-off-by: Your Name <you@example.org>` with the name and e-mail address of your Git configuration. If you forgot it:

```bash
git commit --amend -s --no-edit              # the last commit
git rebase --signoff dev                     # all commits of the branch
```

The CI checks pull requests from forks and names the commits that miss the line. Merge commits are not checked.

## License

Contributions are licensed under the [Apache License 2.0](LICENSE), like the rest of the project.
