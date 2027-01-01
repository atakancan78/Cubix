# Contributing

Thank you for helping. Bug reports, translations and code are welcome.

1. Fork, create a branch, run `npm ci`.
2. Make one change per pull request and add a test for changed behaviour.
3. `npm run typecheck` and `npm test` must pass.
4. New interface texts: write them in English with `tr('…')` and add them to all files in `src/shared/locales`. A test checks this.
5. New components: only with a permissive licence, a pinned version and a SHA-256 checksum in `resources/catalog.json`. Then run `node scripts/make-notices.ts`.

By contributing you agree that your work is released under the MIT License.
