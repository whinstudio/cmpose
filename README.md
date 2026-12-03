# cmpose

Generate Compose Multiplatform apps, Unity games and Ktor backends with purchases, ads, analytics, sign-in and
feature modules already wired in, from tested templates, on your own machine. Your AI agent drives it through MCP.

**MIT licensed. No account, no API key, no server: it runs on your machine.**

<p align="center">
  <img src="docs/assets/cmpose-demo.gif" width="420" alt="One sentence typed to an AI agent, one cmp_generate call, and a Habits project folder with androidApp and iosApp appears. The same follows for a Unity game and a Ktor backend.">
</p>

## Quick start

You need Node.js 20+ and git. Add the server to Claude Code:

    claude mcp add -s user cmpose -- npx -y @cmpose/mcp@4.0.1

Pin the version and update it on purpose, after reading the release notes.

Another MCP client? See [Use with other MCP clients](#use-with-other-mcp-clients).

Then ask your agent:

> Create a blank Compose Multiplatform app called Habits, package com.acme.habits, in ~/Projects, with Room and light/dark theming.

You get a buildable Android + iOS project on disk, generated from a tested template: `androidApp`, `iosApp` (an Xcode
project), a `shared` module with Koin and Navigation, and the Room and theming you asked for. Package, bundle id and app
name are yours throughout.

## What it generates

| Ask for | You get | Options |
|---|---|---|
| **Compose Multiplatform app** | Android + iOS, Koin, Navigation, `showcase` or `blank` template | Ktor networking, Room, DataStore, theming, multi-language, RevenueCat purchases, AdMob ads, detekt, insights (Firebase Crashlytics + Analytics), CI, a Ktor backend (Firebase sign-in, sharing), up to 3 feature modules |
| **Unity game** ("a 2D Unity game called SkyHopper with ads and leaderboards") | Unity 6 (URP), Android + iOS, a sample 2D runner or 3D track, or a blank game | Saving, multi-language, networking, RevenueCat purchases, AdMob ads, Play Games / Game Center leaderboards, insights, a visual theme, up to 3 feature modules |
| **Ktor backend** ("a backend called NotesBackend with sharing") | Firebase sign-in verified on the server, PostgreSQL with Flyway, file uploads, a sample feature to copy, the parts to deploy it as one Docker container | Sharing (spaces, roles and invitations) |

App and game options apply to the `blank` template.
Every option, tool and input: [packages/mcp/README.md](packages/mcp/README.md).
Developer guide for generated projects: https://whinstudio.github.io/cmpose/guide.html

## cmpose and `kotlin new`

JetBrains' [`kotlin new`](https://kotlin-toolchain.org/latest/cli/) (Kotlin Toolchain) and
[kmp.new](https://kmp.jetbrains.com/) give you a clean, official starting point. cmpose starts
where they stop: a project that already has the parts most apps add in their first weeks.

| | `kotlin new` (Kotlin Toolchain 0.14.1) | cmpose 4.0.1 |
|---|---|---|
| How you use it | Interactive CLI or flags; kmp.new in the browser | Ask your AI agent; it calls the local MCP server |
| Build | Kotlin Toolchain (`project.yaml`, Alpha) | Gradle |
| App targets | Android, iOS, desktop, web, server | Android, iOS |
| Starter app | One screen with a button | A sample app (`showcase`) or an empty shell (`blank`) |
| DI and navigation | Not included | Koin, Navigation |
| Data | Not included | Ktor networking, Room, DataStore |
| SDKs | Not included | RevenueCat purchases, AdMob ads with consent, Firebase Crashlytics and Analytics |
| Structure | `shared` and `core` modules | Up to 3 feature modules, theming, multi-language |
| Quality | Sample platform tests | Unit tests, detekt, optional GitHub Actions CI |
| Server | Ktor hello-world module, or a Ktor / Spring Boot template | Ktor backend with Firebase sign-in, PostgreSQL, file uploads, sharing, Docker |
| Games | Not included | Unity 6 mobile game (2D or 3D) with saving, ads, purchases, leaderboards |
| Own templates | Only the four built-in ones | Pinned, tested templates; one version always generates the same project |
| Agent setup | `AGENTS.md`, Compose Hot Reload and klibs.io MCP servers | Skills for Claude Code (see below) |

Pick `kotlin new` for desktop or web targets, Compose Hot Reload or the Kotlin Toolchain build.
Pick cmpose when you want a mobile app, game or backend that is ready for real features on day one.
Compared on 3 Dec 2026 against Kotlin Toolchain 0.14.1.

## Building what it generates

Generating needs only Node.js and git. To build the result:

| Project | You need |
|---|---|
| Compose Multiplatform, Android | Android Studio |
| Compose Multiplatform, iOS | Xcode 26 or newer; the simulator needs an Apple Silicon Mac |
| Unity game | Unity 6 (editor 6000.3.25f1) with Android and iOS Build Support; Xcode for iOS |
| Ktor backend | JDK 21; Docker to deploy it |

## How it works

`@cmpose/mcp` is a local stdio MCP server with ten tools (`cmp_describe`, `cmp_validate`, `cmp_generate`,
`game_describe`, `game_validate`, `game_generate`, `backend_describe`, `backend_validate`, `backend_generate` and
`cache_clear`); `@cmpose/core` is the generator library behind it.

Generation runs entirely on your machine, with no upload. The first generation downloads the pinned template from
GitHub into `$XDG_CACHE_HOME/cmpose` when `XDG_CACHE_HOME` is set, else `~/.cache/cmpose` (override: `CMPOSE_CACHE_DIR`).
Each release pins one tag of each template, so a given version always generates the same project.

The projects you generate are yours.

## Use with Claude Code

In the quick start command, `-s user` makes the server available in every directory; without it,
it is added only for the directory you run the command in.

Optional skills for Claude Code live in [whinstudio/skills](https://github.com/whinstudio/skills):
`cmp-new-project` generates a project through this server asking only four questions, and
`cmp-feature`, `cmp-code-rules`, `cmp-testing` and others help when working in a generated
project. Install one into `~/.claude/skills/`:

    git clone https://github.com/whinstudio/skills.git
    ln -s "$PWD/skills/cmp-new-project" ~/.claude/skills/cmp-new-project

## Use with other MCP clients

Add the server to the client's `mcpServers` configuration:

```json
{
  "mcpServers": {
    "cmpose": {
      "command": "npx",
      "args": ["-y", "@cmpose/mcp@4.0.1"]
    }
  }
}
```

VS Code uses a slightly different file: see [packages/mcp/README.md](packages/mcp/README.md#install).

## Compatibility

From 1.0.0 the MCP tools follow semantic versioning. The current major is 4.x. Each `@cmpose/mcp`
release depends on the `@cmpose/core` release of the same version and pins one tag of each
template, so a given version always generates the same project.

- **Stable in 4.x:** the tool names; every input field listed in
  [packages/mcp/README.md](packages/mcp/README.md#tools), its accepted values and its
  default (the `featuresConfig` keys, the game `flags`, the backend options); the fields of each
  tool's structured result; a refusal's shape (`structuredContent: { ok: false, errors }`, each
  error `{ field, code, message, hint }`) and its `field` and `code` values.
- **A 4.x release may:** add tools, optional fields, flags, values or error codes; accept input an
  earlier release refused; add warnings; move the pinned templates to newer tags (the release
  notes say what the generated projects gain).
- **Needs 5.0:** renaming or removing a tool, field, flag, value or error code; refusing input a
  4.x release accepted; changing a default.
- **4.0 changed:** `templateRef` / `backendTemplateRef` / the game's template ref accept only released tags (a branch
  or a commit is refused); an output directory inside a hidden folder of the home directory is refused
  (`hidden_dir`); a template containing symbolic links is refused.
- **Not covered:** the contents of the generated projects (they follow the pinned templates),
  the text of warnings, errors and hints, and generating from a tag other than the pinned one.
  `templateRef` / `backendTemplateRef` accept only released tags of their own template; a tag
  other than the pinned one gives a warning (its commit is not verified, and an older tag may
  lack newer options).

For agents: call a `*_describe` tool first (options, rules, the pins and whether they are cached),
then the matching `*_validate` with the planned input (nothing is downloaded or written), fix
every field it names, and call `*_generate` with the same input. Read a refusal from
`structuredContent.errors` (or the JSON text block after the human text): `field` is the input to
change, `code` the kind of problem, `hint` what to send instead. A result's `modules`,
`deepLinkScheme` and `recordPath` say what was generated. `cache_clear` drops the downloaded
templates.

## Develop

    npm install
    npm test
    npm run scan    # public hygiene scan: private paths, names, addresses, secrets

The 5 real-template tests in `packages/core/test/fileService.importSort.test.js` and the ones
in `generate.insights.real.test.js` run only when `CMP_REAL_TEMPLATE_DIR` points to a checkout of the template, e.g.
`CMP_REAL_TEMPLATE_DIR=/path/to/template-checkout npm test`; otherwise they are skipped.
When the directory is a checkout's root, the real-template tests copy only the files git tracks.

`CMPOSE_BACKEND_TEMPLATE_DIR` points to a checkout of the backend template (an absolute path).
The MCP server then generates from that checkout instead of the pinned tag: `backend_generate`
and the `server/` of a `cmp_generate` blank project with the backend. Only git's tracked files
are copied, and the result warns that it is not a released tag. The real backend-template tests
in `packages/core/test/backend-generate.real.test.js` (and, together with `CMP_REAL_TEMPLATE_DIR`,
in `generate.backend.real.test.js`) run only when it is set, e.g.
`CMP_REAL_TEMPLATE_DIR=/path/to/template-checkout CMPOSE_BACKEND_TEMPLATE_DIR=/path/to/backend-template-checkout npm test`.

## Feedback

If cmpose saved you time, a star helps other developers find it. Something broke, or an integration is missing?
[Open an issue](https://github.com/whinstudio/cmpose/issues/new/choose); pull requests are welcome, see
[CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)

Built by [Whin Studio](https://whin.studio).
