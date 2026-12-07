# Local Setup

What a machine needs to build Codictator and test it with a harness. See SPEC §2 for the exact toolchain pins.

## Toolchain

| Tool | Version | Notes |
|---|---|---|
| Node.js | The `.nvmrc` pin (SPEC §2.1) | Install through a version manager that reads `.nvmrc` (`nvm`, `nvm-windows`, `fnm`). The npm version comes with it and is pinned by `packageManager` |
| Git | Any current release | On Windows, Git for Windows: generated git hooks run under its `sh` (SPEC §2.4) |
| VS Code | At least the extension's `engines.vscode` floor (SPEC §2.3) | Needed only for extension work in [phase 11](ROADMAP/11-EXTENSION.md) |

## Build and test

Clone, install, build, and test:

```sh
git clone <repo-url> codictator && cd codictator
npm ci --ignore-scripts
npm run build
npm test
```

Then `npm run typecheck` and `npm run lint`. Every other command is in [VALIDATION.md](VALIDATION.md).

## Harness and model

Choose a harness and check its [adapter capabilities and supported versions](SPEC/04-05-ADAPTERS.md). For an unlisted harness, use the Universal adapter with `AGENTS.md`, Git hooks and CI.

Configure your provider and model through the harness's user settings. Keep credentials in the user environment or the harness credential store. If you use Codictator's optional generator, choose a hosted or local endpoint using a [supported protocol](SPEC/04-17-LLM.md).

For a hook adapter that needs first-party evidence, start a real session with the harness and follow its trust requirements. Exercise the enabled hook and collect the input and response observed in that session, alongside the corresponding Codictator event log entry. Check the evidence against [SPEC §4.5.7](SPEC/04-05-ADAPTERS.md#457-verification-and-churn).

## Helpers

A knowledge-graph helper (graphify) and a token saver (caveman) are required once self-hosted (`core/agent-assets-present`); their exact pins then live in `.codictator/config.json` `tools`. Before that they are optional: install them from their own docs. When `graphify-out/` exists, agents query it before scanning the repo ([AGENTIC_WORKFLOW.md](AGENTIC_WORKFLOW.md)).
