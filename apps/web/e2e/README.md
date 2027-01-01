# Browser privacy tests

These check that nothing is sent without consent, using the real consent and
PostHog libraries with all PostHog traffic intercepted. Sign-in and Convex are
faked, so they don't prove the deployed app works.

```sh
pnpm --dir apps/web exec playwright install chromium
pnpm --dir apps/web test:analytics:browser
```

Never point them at a real PostHog project. They use a normal browser identity on
purpose: PostHog ignores bots, so a silent test would pass without proving
anything.

## Against a staging site

`pnpm --dir apps/web test:analytics:browser:staging` needs the `SPENDLY_QA_*`
values described in `apps/web/.env.example`.

- Use two different throwaway accounts. The CLI token must belong to the first.
- The first account's analytics preference is withdrawn.
- Deletion is opened and cancelled, not run.
- Never use production accounts or keys, and never commit saved sign-ins.
