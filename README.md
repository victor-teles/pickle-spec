<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset=".github/assets/banner-light.png" />
    <img src=".github/assets/banner-light.png" alt="Pickle Spec: end-to-end tests your agent writes and you can actually read. Run bunx pickle init." width="100%" />
  </picture>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@pickle-spec/cli"><img src="https://img.shields.io/npm/v/@pickle-spec/cli?label=npm&color=7bc858" alt="npm version" /></a>
  <a href="https://github.com/victor-teles/pickle-spec/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/victor-teles/pickle-spec/ci.yml?branch=main&label=ci&color=7bc858" alt="CI status" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-7bc858" alt="MIT license" /></a>
</p>

# Pickle Spec

End-to-end tests your agent writes and you can actually read.

You write the behavior in Gherkin. Pickle Spec runs each Scenario in a real browser or device, records the evidence, and replays passing runs without calling a model. Specifications, test runs, caches, and artifacts stay on your machine or CI runner.

```gherkin
Feature: Backpack checkout

  Scenario: Standard customer completes a backpack order
    Given I am on the SauceDemo login page
    When I sign in with "standard_user" and "secret_sauce"
    And I add "Sauce Labs Backpack" to the cart
    And I click "Checkout"
    Then "Checkout: Your Information" should be visible
```

## Quick start

```sh
bun add --dev @pickle-spec/cli
bunx pickle init      # app URL, model provider, a first Specification
bunx pickle doctor    # check the setup
bunx pickle run       # run your Specifications
bunx pickle studio    # inspect runs, failures, and evidence
```

`pickle init` writes `.env.example`. Copy it to `.env` and add your model key before the first run.

## What you get

- **Web and native.** Web runs use Stagehand. Native runs use Agent Device on Android Emulators and iOS Simulators.
- **Adaptive runs, then Replay.** A model resolves each step the first time. Later runs replay the cached actions and call a model only when the page changed.
- **Evidence you can review.** Studio shows each step, its evidence, and why it failed, then reruns only the failures.
- **Built for CI and agents.** JUnit reports, tag filters, sharding, and `pickle mcp`, so coding agents can open sessions, run Specifications, and read results.

## Documentation

- [Web quick start](apps/docs/content/docs/web/quick-start.mdx) and [native testing](apps/docs/content/docs/native/index.mdx)
- [Gherkin syntax](apps/docs/content/docs/concepts/syntax.mdx) and [how it works](apps/docs/content/docs/concepts/how-it-works.mdx)
- [Studio](apps/docs/content/docs/guides/studio.mdx), [Replay](apps/docs/content/docs/guides/replay.mdx), and [CI](apps/docs/content/docs/guides/ci.mdx)
- [Coding agents](apps/docs/content/docs/guides/coding-agents.mdx)
- [Capability and release evidence](docs/capability-status.md): what is supported and how each part was verified

Run the docs site locally with `bun install && bun run docs`, then open [localhost:3000](http://localhost:3000).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and [development and releases](apps/docs/content/docs/contributing/development.mdx). Report security issues as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
