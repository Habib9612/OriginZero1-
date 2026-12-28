## Summary

<!-- Briefly describe what this PR changes and why. -->

## Type of Change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor / hygiene
- [ ] Documentation / CI
- [ ] Security fix

## Verification Checklist

- [ ] `npm run typecheck` (`tsc --noEmit`) passes
- [ ] `npm test` passes (and `npm run test:postgres` if database logic changed)
- [ ] `npm run build` (`vite build && npm run build:server`) passes
- [ ] No secrets, `.env` files, or build artifacts (`dist/`, `dist-server/`) committed
- [ ] Updated relevant docs if API surface, env vars, or behavior changed

## Notes / Risk

<!-- Any migration notes, feature flags, or follow-ups (e.g. LICENSE choice, opt-in flags). -->
