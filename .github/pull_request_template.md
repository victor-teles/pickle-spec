## Summary

<!-- What changes, and why. Keep it short. -->

## Linked issue

<!-- For example: Closes #123. Write "None" if there is no issue. -->

## Checks run

<!-- Check each command you ran and that exited 0. -->

- [ ] `bun run lint`
- [ ] `bun run typecheck`
- [ ] `bun run test`
- [ ] `bun run test:integration` (CLI workflows, Studio, or adapters changed)
- [ ] `bun run test:e2e` (CLI workflows, Studio, or adapters changed)
- [ ] `bun run --cwd apps/docs verify:content` (documentation changed)

## Documentation and changelog

- [ ] Documentation is updated, or no user-visible behavior changed.
- [ ] The title is a Conventional Commit (`feat:`, `fix:`, `docs:`, ...);
      release-please turns `feat` and `fix` titles into CHANGELOG entries.
- [ ] No planned feature is described as available.

## Secrets

- [ ] This pull request, its fixtures, and its screenshots contain no API keys,
      cookies, tokens, passwords, or private URLs.

## Studio UI changes

<!-- Delete this section if Studio UI did not change. -->

- [ ] Follows `DESIGN.md` and the Studio section of `CONTRIBUTING.md`
      (shadcn Mira primitives from the registry).
- [ ] Keyboard only: every new control is reachable and usable, and focus is
      visible and preserved during live updates.
- [ ] Reduced motion is honored.
- [ ] Checked against WCAG 2.2 AA (contrast, names, and roles).
- [ ] Screenshots of the change are attached, with no secrets in them.
