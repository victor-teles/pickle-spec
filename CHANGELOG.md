# Changelog

Notable changes to Pickle Spec are recorded in this file. All seven
`@pickle-spec/*` packages release together at one version.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Entries for versions released before this file existed were imported from the
[GitHub releases](https://github.com/victor-teles/pickle-spec/releases). Those release notes list merged pull
requests; each entry keeps the pull request title as written.

From the next release on, [release-please](https://github.com/googleapis/release-please)
writes the entries from Conventional Commit pull request titles, and the
**Upgrading** section from the `upgrade:` notes in pull request descriptions
(see [Write upgrade notes](CONTRIBUTING.md#write-upgrade-notes)). Do not edit
this file by hand.

Each release lists the steps to upgrade to it under **Upgrading**, or says "No
upgrade steps." The Upgrading sections of the imported releases were written
afterwards from the changes between their tags.

## [1.5.3] - 2026-09-15

- Add npm config token to publish workflow ([#140](https://github.com/victor-teles/pickle-spec/pull/140))

### Upgrading

No upgrade steps.

Full changelog: [v1.5.1...v1.5.3](https://github.com/victor-teles/pickle-spec/compare/v1.5.1...v1.5.3)

## [1.5.2] - 2026-09-14

- Add npm config token to publish workflow ([#140](https://github.com/victor-teles/pickle-spec/pull/140))

### Upgrading

No upgrade steps.

Full changelog: [v1.5.1...v1.5.2](https://github.com/victor-teles/pickle-spec/compare/v1.5.1...v1.5.2)

## [1.5.1] - 2026-09-14

- Fix flaky Studio end-to-end tests ([#139](https://github.com/victor-teles/pickle-spec/pull/139))

### Upgrading

No upgrade steps.

Full changelog: [v1.5.0...v1.5.1](https://github.com/victor-teles/pickle-spec/compare/v1.5.0...v1.5.1)

## [1.5.0] - 2026-09-14

- Enforce cognitive complexity limit of 10 ([#97](https://github.com/victor-teles/pickle-spec/pull/97))
- feat: cache Adaptive step prefixes and default the timeline to essential ([#98](https://github.com/victor-teles/pickle-spec/pull/98))
- feat(web): capture screenshots and recordings on stock runs ([#99](https://github.com/victor-teles/pickle-spec/pull/99))
- fix(studio): compile the UI once per process ([#100](https://github.com/victor-teles/pickle-spec/pull/100))
- feat(web): connect to custom CDP browsers ([#101](https://github.com/victor-teles/pickle-spec/pull/101))
- feat(studio): add entity deep links ([#102](https://github.com/victor-teles/pickle-spec/pull/102))
- feat(studio): guide first green run ([#103](https://github.com/victor-teles/pickle-spec/pull/103))
- Revise roadmap and polish Studio command search ([#104](https://github.com/victor-teles/pickle-spec/pull/104))
- Victor teles/custom cdp web driver ([#105](https://github.com/victor-teles/pickle-spec/pull/105))
- Victor teles/polish header search ([#106](https://github.com/victor-teles/pickle-spec/pull/106))
- feat(studio): stream live browser viewports in result inspection ([#108](https://github.com/victor-teles/pickle-spec/pull/108))
- feat: add shared evidence observations to run events ([#109](https://github.com/victor-teles/pickle-spec/pull/109))
- feat(cli): add project environment doctor ([#111](https://github.com/victor-teles/pickle-spec/pull/111))
- Migrate tests to Vitest mocks ([#110](https://github.com/victor-teles/pickle-spec/pull/110))
- feat(web): capture and link diagnostic evidence artifacts ([#112](https://github.com/victor-teles/pickle-spec/pull/112))
- ci: enable Turborepo remote cache ([#113](https://github.com/victor-teles/pickle-spec/pull/113))
- feat(mobile): add live device mirroring ([#114](https://github.com/victor-teles/pickle-spec/pull/114))
- feat(cli): streamline native app configuration and discovery ([#115](https://github.com/victor-teles/pickle-spec/pull/115))
- feat: add Pickle Spec documentation app ([#116](https://github.com/victor-teles/pickle-spec/pull/116))
- refactor(cli): split unit and integration test suites ([#117](https://github.com/victor-teles/pickle-spec/pull/117))
- feat(studio): add time-travel result inspection ([#118](https://github.com/victor-teles/pickle-spec/pull/118))
- refactor: reorganize tests by execution boundary ([#119](https://github.com/victor-teles/pickle-spec/pull/119))
- refactor(studio): migrate app to TanStack Start and add Runs Dashboard ([#120](https://github.com/victor-teles/pickle-spec/pull/120))
- Refactor runner execution, caching, and result persistence ([#121](https://github.com/victor-teles/pickle-spec/pull/121))
- refactor: modernize project architecture ([#122](https://github.com/victor-teles/pickle-spec/pull/122))
- feat(cli): add project environment doctor ([#123](https://github.com/victor-teles/pickle-spec/pull/123))
- chore: configure TypeScript path aliases ([#124](https://github.com/victor-teles/pickle-spec/pull/124))
- feat(studio): add downloadable report formats ([#125](https://github.com/victor-teles/pickle-spec/pull/125))
- feat: improve Studio run reporting and UI flows ([#128](https://github.com/victor-teles/pickle-spec/pull/128))
- feat(studio): improve multi-run workbench UX ([#129](https://github.com/victor-teles/pickle-spec/pull/129))
- feat(studio): add artifact preview and download actions ([#130](https://github.com/victor-teles/pickle-spec/pull/130))
- Add AI engineering action plan and launch growth roadmap ([#131](https://github.com/victor-teles/pickle-spec/pull/131))
- docs: reconcile capability evidence and release validation ([#132](https://github.com/victor-teles/pickle-spec/pull/132))
- feat: add candidate execution plan validation ([#133](https://github.com/victor-teles/pickle-spec/pull/133))
- Migrate agent guidance to AGENTS.md ([#134](https://github.com/victor-teles/pickle-spec/pull/134))
- Polish the specification plan editor ([#135](https://github.com/victor-teles/pickle-spec/pull/135))
- Clarify task requests and update project documentation ([#137](https://github.com/victor-teles/pickle-spec/pull/137))
- Prioritize roadmap work and harden Studio run evidence flows ([#138](https://github.com/victor-teles/pickle-spec/pull/138))

### Upgrading

- `@pickle-spec/cli` now requires Bun 1.4.2 or newer (`engines.bun`). If
  `bun --version` prints an older version, run `bun upgrade` first.

Full changelog: [v1.1.0...v1.5.0](https://github.com/victor-teles/pickle-spec/compare/v1.1.0...v1.5.0)

## [1.1.0] - 2026-08-26

- feat: establish versioned runner kernel and workspace seam ([#31](https://github.com/victor-teles/pickle-spec/pull/31))
- feat(cli): add `pickle init` and `pickle check` for project initialization and validation ([#32](https://github.com/victor-teles/pickle-spec/pull/32))
- Give Specifications durable identity and lifecycle ([#33](https://github.com/victor-teles/pickle-spec/pull/33))
- Select test suites and execution target profiles ([#34](https://github.com/victor-teles/pickle-spec/pull/34))
- Run web Scenarios in Adaptive and Replay modes ([#35](https://github.com/victor-teles/pickle-spec/pull/35))
- Upgrade to TypeScript 7 and share workspace versions through a Bun ca… ([#36](https://github.com/victor-teles/pickle-spec/pull/36))
- Persist immutable test runs and CI outputs ([#37](https://github.com/victor-teles/pickle-spec/pull/37))
- Rerun, import, compare, and export test runs ([#38](https://github.com/victor-teles/pickle-spec/pull/38))
- Pool isolated web sessions and schedule globally ([#39](https://github.com/victor-teles/pickle-spec/pull/39))
- Meet the web performance and fidelity gates ([#40](https://github.com/victor-teles/pickle-spec/pull/40))
- Launch Studio with live web run diagnosis ([#41](https://github.com/victor-teles/pickle-spec/pull/41))
- Author Specifications in Studio ([#42](https://github.com/victor-teles/pickle-spec/pull/42))
- Manage Git, suites, and targets in Studio (#23) ([#43](https://github.com/victor-teles/pickle-spec/pull/43))
- Review and promote candidate plans in Studio ([#44](https://github.com/victor-teles/pickle-spec/pull/44))
- Add Studio run history and portable archives ([#45](https://github.com/victor-teles/pickle-spec/pull/45))
- Harden Studio specification editing and result workflows ([#46](https://github.com/victor-teles/pickle-spec/pull/46))
- Author specifications studio ([#47](https://github.com/victor-teles/pickle-spec/pull/47))
- feat: add Studio history and portable archive support ([#48](https://github.com/victor-teles/pickle-spec/pull/48))
- Add iOS mobile adapter and simulator execution support ([#49](https://github.com/victor-teles/pickle-spec/pull/49))
- Improve the default reporter with a Specification-first terminal output ([#56](https://github.com/victor-teles/pickle-spec/pull/56))
- docs: add Pickle Spec brand assets ([#57](https://github.com/victor-teles/pickle-spec/pull/57))
- Stream ordered Specification blocks during execution ([#58](https://github.com/victor-teles/pickle-spec/pull/58))
- Add live terminal progress reporting ([#59](https://github.com/victor-teles/pickle-spec/pull/59))
- Render actionable failure and infrastructure diagnostics in CLI output ([#60](https://github.com/victor-teles/pickle-spec/pull/60))
- Report CLI run results truthfully ([#61](https://github.com/victor-teles/pickle-spec/pull/61))
- Handle interrupted and invalid run outcomes ([#73](https://github.com/victor-teles/pickle-spec/pull/73))
- Add confidential execution caching and adaptive replay support ([#74](https://github.com/victor-teles/pickle-spec/pull/74))
- Implement mobile Studio targets and release automation ([#75](https://github.com/victor-teles/pickle-spec/pull/75))
- Victor teles/implement issues 28 30 ([#76](https://github.com/victor-teles/pickle-spec/pull/76))
- Simplify local storage and cache successful Adaptive executions ([#88](https://github.com/victor-teles/pickle-spec/pull/88))
- Derive test evidence and exports from test runs ([#89](https://github.com/victor-teles/pickle-spec/pull/89))
- Improve Studio result evidence inspection ([#90](https://github.com/victor-teles/pickle-spec/pull/90))
- Use the Test result inspector as the live evidence workspace ([#91](https://github.com/victor-teles/pickle-spec/pull/91))
- Finish execution caching and evidence inspection for issue #80 ([#93](https://github.com/victor-teles/pickle-spec/pull/93))
- Implement issues 81–87 across CLI, runner, mobile, and Studio ([#94](https://github.com/victor-teles/pickle-spec/pull/94))
- Fill in Studio Mira design system ([#95](https://github.com/victor-teles/pickle-spec/pull/95))
- feat(studio): keep run progress on the origin control ([#96](https://github.com/victor-teles/pickle-spec/pull/96))

### Upgrading

- The `pickle-spec` package is replaced by the `@pickle-spec/*` package set.
  Remove `pickle-spec` and install `@pickle-spec/cli` as a dev dependency. The
  executable is still `pickle`.
- Configuration moves from `pickle.config.ts` to `pickle.config.jsonc`. This
  release does not read `pickle.config.ts`; without `pickle.config.jsonc` it
  runs with defaults. Run `pickle init` to create `pickle.config.jsonc` (it
  skips files that exist), then move your settings into it.
- `pickle check` now requires a state tag (`@pickle:state:active`, `draft`, or
  `deprecated`) on every Feature. Run `pickle migrate` to preview and add the
  state tags and durable `@pickle:id` tags.

Full changelog: [v1.0.2...v1.1.0](https://github.com/victor-teles/pickle-spec/compare/v1.0.2...v1.1.0)

## [1.0.2] - 2026-03-08

- feat: auto-detect package manager in pickle init ([#9](https://github.com/victor-teles/pickle-spec/pull/9))

### Upgrading

No upgrade steps.

Full changelog: [v1.0.1...v1.0.2](https://github.com/victor-teles/pickle-spec/compare/v1.0.1...v1.0.2)

## [1.0.1] - 2026-03-08

- feat: update publish workflow to commit version bumps and enhance dep… ([#8](https://github.com/victor-teles/pickle-spec/pull/8))

### Upgrading

No upgrade steps.

Full changelog: [v1.0.0...v1.0.1](https://github.com/victor-teles/pickle-spec/compare/v1.0.0...v1.0.1)

## [1.0.0] - 2026-03-07

- refactor: browser config ([#3](https://github.com/victor-teles/pickle-spec/pull/3))
- Victor teles/server url only ([#4](https://github.com/victor-teles/pickle-spec/pull/4))
- feat: add parallel execution support with progress reporting ([#5](https://github.com/victor-teles/pickle-spec/pull/5))
- feat: solved performance issues ([#6](https://github.com/victor-teles/pickle-spec/pull/6))
- feat: enhance README with multi-language support and parallel execution details ([#7](https://github.com/victor-teles/pickle-spec/pull/7))

### Upgrading

- Rename the `stagehand` key in `pickle.config.ts` to `browser`. This release
  still reads `stagehand` as an alias.
- Scenarios in a Feature now run up to 3 at a time by default. To run them one
  at a time, set `concurrency: 1` in `pickle.config.ts`.

Full changelog: [v0.0.2...v1.0.0](https://github.com/victor-teles/pickle-spec/compare/v0.0.2...v1.0.0)

## [0.0.2] - 2026-03-02

- docs: add comprehensive README ([#2](https://github.com/victor-teles/pickle-spec/pull/2))

### Upgrading

- The executable is renamed from `pickle-spec` to `pickle`. Update scripts that
  call `pickle-spec`.
- The default model changes from `claude-3-5-sonnet-latest` to
  `claude-4-6-sonnet-latest`. To keep the previous model, set
  `stagehand.modelName`.

Full changelog: [v0.0.1...v0.0.2](https://github.com/victor-teles/pickle-spec/compare/v0.0.1...v0.0.2)

## [0.0.1] - 2026-03-01

- Add CI/CD workflows and core pickle-spec implementation ([#1](https://github.com/victor-teles/pickle-spec/pull/1))

### Upgrading

No upgrade steps. This is the first release.

Full changelog: [commits up to v0.0.1](https://github.com/victor-teles/pickle-spec/commits/v0.0.1)

[1.5.3]: https://github.com/victor-teles/pickle-spec/releases/tag/v1.5.3
[1.5.2]: https://github.com/victor-teles/pickle-spec/releases/tag/v1.5.2
[1.5.1]: https://github.com/victor-teles/pickle-spec/releases/tag/v1.5.1
[1.5.0]: https://github.com/victor-teles/pickle-spec/releases/tag/v1.5.0
[1.1.0]: https://github.com/victor-teles/pickle-spec/releases/tag/v1.1.0
[1.0.2]: https://github.com/victor-teles/pickle-spec/releases/tag/v1.0.2
[1.0.1]: https://github.com/victor-teles/pickle-spec/releases/tag/v1.0.1
[1.0.0]: https://github.com/victor-teles/pickle-spec/releases/tag/v1.0.0
[0.0.2]: https://github.com/victor-teles/pickle-spec/releases/tag/v0.0.2
[0.0.1]: https://github.com/victor-teles/pickle-spec/releases/tag/v0.0.1
