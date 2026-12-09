# Release validation

The compatible release set contains seven npm packages at one version. A
release is compatible only when all seven package artifacts pass together:

| Package                      | Public install surface                                                                                                  |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `@pickle-spec/configuration` | `@pickle-spec/configuration`                                                                                            |
| `@pickle-spec/spec`          | `@pickle-spec/spec`, `@pickle-spec/spec/schemas`                                                                        |
| `@pickle-spec/runner`        | `@pickle-spec/runner`, `@pickle-spec/runner/benchmarking`, `@pickle-spec/runner/schemas`, `@pickle-spec/runner/testing` |
| `@pickle-spec/web`           | `@pickle-spec/web`                                                                                                      |
| `@pickle-spec/mobile`        | `@pickle-spec/mobile`                                                                                                   |
| `@pickle-spec/studio`        | Installed by the CLI for `pickle studio`                                                                                |
| `@pickle-spec/cli`           | The `pickle` executable                                                                                                 |

The release preparation script derives the version from a
`v<major>.<minor>.<patch>` tag, applies it to all seven packages, and refreshes
the lockfile so packed workspace dependencies use that version. Validation
checks each package artifact. Generated version changes are not committed back
to the repository.

The [publish workflow](../.github/workflows/publish.yml) publishes
`configuration spec runner web mobile studio cli` in dependency order.
Release acceptance tests compare this order with the
[release package definitions](../scripts/release-packages.ts). A failed check
stops the job before publication.

Stable versions publish with the npm `latest` dist-tag. A prerelease uses its
lowercase leading identifier as the dist-tag (`v2.0.0-rc.1` uses `rc`). The
release rejects numeric, unsafe, overlong, or `latest` prerelease identifiers.

## Release flow

[release-please](../.github/workflows/release-please.yml) keeps one release
pull request open on `main`. It proposes the next version from the Conventional
Commit titles merged since the last tag (`fix` → patch, `feat` → minor, `!` →
major) and adds their entries to [CHANGELOG.md](../CHANGELOG.md). The current
version lives in [`.release-please-manifest.json`](../.release-please-manifest.json);
`package.json` versions are not changed.

1. Run the required gates below on the release pull request's branch.
2. Check the release notes. See [Check the release notes](#check-the-release-notes).
3. Merge the release pull request. release-please creates the `v<x.y.z>` tag and
   the GitHub release with that version's CHANGELOG entries.
4. release-please dispatches the publish workflow on the new tag. The publish
   workflow is unchanged: it derives the lockstep version from the tag, repeats
   the gates, and publishes.

A GitHub release created by hand still starts the publish workflow. After one,
set `.release-please-manifest.json` to the published version so the next
release pull request starts from it. To force a version, add a
`Release-As: x.y.z` line to a commit body on `main`.

## Release notes

[`release-please-config.json`](../release-please-config.json) maps commit
types to CHANGELOG sections in this order:

| Source                                                     | Section            |
| ---------------------------------------------------------- | ------------------ |
| `!` after the type, or a `BREAKING CHANGE:` line           | ⚠ BREAKING CHANGES |
| `upgrade:` lines in a pull request's commit override block | Upgrading          |
| `feat` title                                               | Added              |
| `perf` title                                               | Changed            |
| `fix` title                                                | Fixed              |
| `revert` title                                             | Reverted           |
| `docs`, `refactor`, `test`, `build`, `ci`, `chore` titles  | Not listed         |

`upgrade` is not a pull request title type. Contributors add `upgrade:` lines
in a `BEGIN_COMMIT_OVERRIDE` block in the pull request description, as
[CONTRIBUTING.md](../CONTRIBUTING.md#write-upgrade-notes) describes.
release-please reads that block from the merged pull request in place of the
squash commit message
([release-please: How can I fix release notes?](https://github.com/googleapis/release-please#how-can-i-fix-release-notes)).
Each `upgrade:` line becomes one entry under **Upgrading**, because a message
can hold more than one Conventional Commit
([release-please: What if my PR contains multiple fixes or features?](https://github.com/googleapis/release-please#what-if-my-pr-contains-multiple-fixes-or-features)).
Sections follow the order of `changelog-sections`, and breaking changes come
first. Within a section, entries are sorted alphabetically. This mapping was
checked by rendering notes with release-please 17.12.0; the workflow's
`release-please-action@v4` bundles a 17.x release.

### Check the release notes

Before you merge the release pull request, read its CHANGELOG entry:

1. Every user-visible change is listed under **Added**, **Changed**, or
   **Fixed**. If a pull request is missing or in the wrong section, add a
   commit override block with the corrected title to that merged pull request's
   description. release-please updates the release pull request the next time
   a commit lands on `main`.
2. Every merged pull request that checked "commit override block" under
   **Upgrading notes** in its template has its `upgrade:` lines under
   **Upgrading**. Fix a missing one the same way.
3. If the release has no upgrade steps, say so. As the last step before you
   merge, add this text to the new entry in `CHANGELOG.md` on the release
   branch, and to the release notes between the `---` lines of the release
   pull request description:

   ```markdown
   ### Upgrading

   No upgrade steps.
   ```

   release-please creates the GitHub release from the notes in the release
   pull request description
   ([release-please design: Creating GitHub releases](https://github.com/googleapis/release-please/blob/main/docs/design.md#creating-github-releases)).
   It rewrites the release pull request when another commit lands on `main`,
   so make this edit last and check it again if `main` moved. If the release
   is already created, edit the GitHub release instead. Editing a release does
   not start the publish workflow, which runs only when a release is published
   or when release-please dispatches it.

### Upgrading notes for the next release (draft)

The changes on this branch since v1.5.3 did not land through pull requests with
commit override blocks. When they land on `main`, put these lines in the
commit override block of the pull request that lands them, after its title
line. If they land another way, add them to the release pull request as step 3
describes. Remove a line if the change it describes does not ship.

```text
upgrade: The run index schema changes from 5 to 6. Pickle Spec rebuilds the index from the stored runs the next time it lists them. No action is needed.

upgrade: With `--shard`, Scenarios tagged `ignore` are now assigned to shard 1. Per-shard Scenario counts in CI can change.

upgrade: Under `--cache-only`, a Replay that runs every cached step and then fails an assertion is now a cache hit with an assertion failure. It no longer reports `failure-kind=cache-miss` or a `replay-diverged` event. Update scripts that count cache misses.

upgrade: When a cached web step no longer matches, Replay now hands that step to Adaptive execution, so a Scenario that used to fail on a stale locator can pass and is reported as Adaptive with a reason. A passing repair no longer replaces the cached path: it is recorded as unconfirmed. Accept it with `pickle run --refresh-cache` or in the Studio Plan view.

upgrade: `pickle check` now rejects Examples headers that start with `secret:` and `<secret:NAME>` handles inside Examples cells. Rename such headers or move the value out of the Examples table.

upgrade: A configuration with the top-level `web` block still loads, as a profile named `web`. Run `pickle migrate` to rewrite it to `executionTargetProfiles.<id>.web`; Studio Settings refuses to save the file until you do.

upgrade: `pickle doctor` now starts its output with the CLI version, Bun version, and platform. Update scripts that parse the first line of its output.
```

Confirm before the release, then add or drop:

- Plan 001 accepted a one-time Execution cache invalidation when the two web
  configuration shapes were merged. Confirm which projects lose their cached
  entries before you add an `upgrade:` line about the first run after
  upgrading using Adaptive execution and a model key.
- Plan 009 recognizes `Then the page matches the "x" screenshot` and similar
  steps as visual steps without the model. Confirm whether an existing
  Specification with that wording changes behavior.

## Required gates

The supported release runtime is Bun 1.4.2, pinned by the root
`packageManager` field and used by both CI and the publish workflow. Run these
gates from the repository root with that exact version before merging the
release pull request:

```sh
bun install --frozen-lockfile
bun run lint
bun run typecheck
bun run test
bun run test:integration
bun run test:e2e
bun run release:check
bun run release:install-check
bun run benchmark:replay
```

`bun run test` runs script tests and package unit suites, including controlled
web/mobile adapter conformance and Studio static-rendering tests. Turbo may
reuse cached results. It does not run the CLI integration or Studio browser
E2E suites and does not require model credentials or live execution targets.

The [CI workflow](../.github/workflows/ci.yml) runs `bun run test:integration`
and `bun run test:e2e` in a separate job. These cover CLI workflows and the
rendered Studio browser seam. Provisioned mobile smoke tests are opt-in and
skip without their environment flags; a green E2E job does not certify a real
Android Emulator or iOS Simulator run. CI currently uses Ubuntu runners and
does not provision an iOS Simulator.

The publish workflow runs integration and E2E on the checked-out release
revision before publishing. Either command failing stops publication. These
checks exercise controlled CLI and Studio workflows; provisioned target smoke
tests and installation of the exact published version remain separate evidence.

`bun run release:check` verifies lockstep versions, exact package export maps,
the installed `pickle` executable, the Studio dependency, removal of the legacy
monolithic package, excluded test sources, and `bun pm pack` for every package.
It also verifies the repository's MIT license and each package's description,
license, homepage, source directory, and supported Bun version.

`bun run release:install-check` packs all seven packages and installs the
artifacts in a clean temporary project. It imports every public entry point,
runs the installed CLI, starts the packaged Studio build, and requests its HTML.
It also imports a schema-version 2 run archive, exports it with the current
package set, and imports that archive into a second isolated project. The
prepublication project uses local tarball overrides because internal package
dependencies already refer to the final lockstep version.

## Previous-version recovery

Do not unpublish a broken version. Move the affected dist-tag to the last known
good version, then verify that exact version in a clean project. For example:

```sh
npm dist-tag add @pickle-spec/configuration@<previous-version> latest
npm dist-tag add @pickle-spec/spec@<previous-version> latest
npm dist-tag add @pickle-spec/runner@<previous-version> latest
npm dist-tag add @pickle-spec/web@<previous-version> latest
npm dist-tag add @pickle-spec/mobile@<previous-version> latest
npm dist-tag add @pickle-spec/studio@<previous-version> latest
npm dist-tag add @pickle-spec/cli@<previous-version> latest

mkdir pickle-recovery-check && cd pickle-recovery-check
bun init -y
bun add --exact @pickle-spec/cli@<previous-version>
bunx pickle --version
bunx pickle import /path/to/run.archive.json
bunx pickle studio --no-open
```

Move all seven package tags as one operation. If one command fails, stop broad
distribution and finish the set before announcing recovery. Existing projects
can pin `@pickle-spec/cli` to the previous version and run `bun install`.
Run archives remain immutable during import. Keep the source archive until the
recovered Studio displays the imported run.

## Provisioned smoke tests

The [capability and release evidence inventory](capability-status.md) records
the audited revision, supported task scope, checks actually run, and remaining
verification gaps. An implementation checkbox or this procedure alone is not
release evidence. Package packing does not verify npm publication or installation
of the exact public version.

Live smoke tests are evidence in addition to the required gates. Run only the
checks for which the environment is provisioned and record the operating
system, execution target, application revision, and Pickle Spec revision.

- Web: from `apps/example`, provide the configured model credential and local
  Chrome, then run `bun run smoke`.
- Android Emulator: follow the environment variables and command in
  [`packages/mobile/README.md`](../packages/mobile/README.md#real-emulator-smoke-test).
- iOS Simulator: follow the environment variables and command in
  [`packages/mobile/README.md`](../packages/mobile/README.md#real-ios-simulator-smoke-test).

Attached CDP and Browserbase have connection implementations and controlled
tests, but no dedicated live smoke recipe in this policy. Roadmap gate L3 owns their
provisioned acceptance evidence. A local web smoke does not certify either.
`pickle doctor` checks CDP URL syntax and Browserbase configuration without
testing remote connectivity or successful model authentication.

The web Replay performance and fidelity gates are controlled required checks;
live web, Emulator, and Simulator measurements remain provisioned smoke
evidence.

## Release scope

This release is local-first. Specifications, configuration, credentials,
execution caches, test runs, and test artifacts remain on the user's machine or
CI runner unless the user explicitly exports them or an adapter sends redacted
data to its configured model provider.

This release does not include a Pickle Spec cloud service, synchronization,
hosted collaboration, hosted report storage, or physical-device provisioning.
Android Emulator and iOS Simulator installation, images, boot state, and test
applications belong to the local or CI environment.
