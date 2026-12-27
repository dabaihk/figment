# Contributing

Issues and pull requests are welcome. For a larger change, open an issue first, so nobody builds something that does not fit.

```bash
npm ci
npm run typecheck
npm run build
npm test                                            # real Claude Code program, scripted model, no account
npx playwright-core install chromium && npm run test:browser
```

- One process, one database file, few dependencies. Please keep it that way.
- Anything that decides what reaches the person belongs in `server/attention.ts`. Before you add a notice, ask whether the crew could settle the matter itself.
- Anything about who may do what needs a test in `test/access.test.ts` that tries to get around it.
- Words the captain reads are short and plain. Ship terms belong in `web/src/voice.ts`, and a button must still say what it does.
- Pull requests go to `main`. The branch `release` only ever moves forward to a commit of `main` that has been in use for a while, and every installation that updates itself follows it. Titles of commits are shown there as what is new, so write them for the people who use Figment.
- By contributing you agree that your work is released under the MIT licence.
