# Security policy

## Supported versions

Security fixes go into the latest released minor version. Older versions do
not receive fixes; upgrade to the latest release first.

| Version | Supported |
| ------- | --------- |
| 1.5.x   | Yes       |
| < 1.5   | No        |

All seven `@pickle-spec/*` packages release together at one version. See
[Release validation](docs/releasing.md) for the release set and for moving the
npm `latest` tag back to a previous version.

## Report a vulnerability

A private reporting channel is not set up yet. This repository does not have
GitHub private vulnerability reporting turned on, and there is no security
email address.

Do not post details of a vulnerability in a public issue, pull request, or
commit. Instead:

1. [Open an issue](https://github.com/victor-teles/pickle-spec/issues/new)
   with the title "Security: request for a private contact".
2. Leave out all details: no description of the problem, affected component,
   proof of concept, logs, or screenshots.
3. Wait for a maintainer to reply with a private contact, then send the details
   there.

When you send the details, include the Pickle Spec version, the affected
command or package, the execution target, and the steps to reproduce. Remove
real credentials, cookies, tokens, and private URLs from anything you send.

## Scope

Reports about these parts of Pickle Spec are in scope:

- The `pickle` CLI and its commands, including project configuration and the
  files it writes.
- The local Studio server started by `pickle studio`: its loopback binding,
  `--remote <host>` option, session token, origin checks, and response headers.
- The execution-target adapters: local and attached-CDP browsers, Browserbase,
  Android Emulator, and iOS Simulator.
- Storage of test runs, evidence, the Execution cache, and model keys saved
  from Studio.
- Exports and run archives, and the redaction applied to stored results and
  evidence.

These are out of scope:

- Vulnerabilities in dependencies such as Stagehand or Agent Device. Report
  those to their maintainers. Tell us if Pickle Spec uses the affected code in a
  way that makes it exploitable.
- Data that you put in step text or Scenario Outline values reaching your model
  provider. Step text is sent as written; redaction protects stored results, not
  model input. Use test accounts and test data in Specifications.
- Behavior of your application, your model provider, or a remote browser
  service.

Pickle Spec has no hosted service. Specifications, test runs, caches, and
credentials stay on your computer or CI runner unless you export them, CI
uploads them, or an adapter sends data to its configured model provider or
remote browser.
