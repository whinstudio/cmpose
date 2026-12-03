# Contributing to cmpose

Thanks for taking the time. Bug reports, ideas and pull requests are all welcome.

## Report a bug or ask for a feature

Open an [issue](https://github.com/whinstudio/cmpose/issues/new/choose). For a bug, include:

- the `@cmpose/mcp` version and your MCP client (Claude Code, Cursor, …)
- the tool you called (`cmp_generate`, `game_generate`, `backend_generate`, …) and its input
- what happened and what you expected; for a build failure, the first error lines

A generated project contains `.cmpose/generation.json`, which records the input and the template version. Attach it
when you can; it holds no secrets.

Issues about the generated projects (the Compose Multiplatform app, the Unity game or the Ktor backend) belong here too.
The template repositories (`cmpose-template`, `cmpose-game-template`, `cmpose-backend-template`) are read-only snapshots.

Found a security problem? Do not open a public issue; use
[private vulnerability reporting](https://github.com/whinstudio/cmpose/security/advisories/new) instead.

## Work on the code

You need Node.js 20+ and git.

    npm install
    npm test        # unit tests for @cmpose/core and @cmpose/mcp
    npm run scan    # public hygiene scan: private paths, names, addresses, secrets

See [Develop](README.md#develop) in the README for the tests that run against a real template checkout.

## Pull requests

- Branch from `develop` and open the pull request against `develop`.
- Keep a pull request to one change, and add or update tests for it.
- Run `npm test` and `npm run scan` before you push; both must pass.
- If the change touches a tool's inputs, outputs or errors, update [packages/mcp/README.md](packages/mcp/README.md)
  and check [Compatibility](README.md#compatibility): a breaking change needs a new major version.
- Write commit messages in the imperative (`fix: refuse an empty package name`).

By contributing you agree that your contribution is licensed under the [MIT License](LICENSE).
