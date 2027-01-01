# Analytics runbook

Opt-in product analytics with PostHog EU.

## Decisions

- **Opt-in everywhere.** Unknown, expired, outdated or withdrawn consent sends
  nothing. Nothing from before consent is stored or sent later.
- **Two permissions.** Website visits need a yes in that browser. Signed-in use,
  including CLI and agents, needs a yes on the account. Settings sets both.
- **Never send** amounts, balances, notes, names, emails or full URLs. No session
  replay, autocapture or ad pixels.
- **Activation** is a person's first recorded expense, not finishing setup.
  Deleting it and adding another doesn't count again.
- **Retention** means recording expenses again in later weeks. Web visits are a
  secondary measure, because CLI and agent users may never visit.
- **Attribution** describes the link someone used. Only approved UTM combinations
  count; anything else is unattributed, never guessed.
- **Analytics must never block** saving money records.
- Charts cover only people who opted in, so never read them as all users.
- **Collecting something new means asking everyone again.** The privacy page
  promises this, so raise the notice version in the same change.
- Keep `/privacy` true to the code, and update its date with any change.

## Switching capture on or off

Backend capture is `POSTHOG_ENABLED` on the Convex deployment. Browser capture is
`NEXT_PUBLIC_POSTHOG_ENABLED` at web build time. To stop everything, turn off
both and redeploy web. Pages already open keep the old setting until they reload
or see a withdrawal. Deletion keeps working while capture is off, so never stop
it as part of a rollback.

## Dashboards

`pnpm analytics:manifest` prints the charts and `pnpm analytics:setup` previews
the changes, both offline. Only `pnpm analytics:setup --apply` writes to PostHog.

- Pass keys through a private shell environment, never as arguments or in files.
  Use a key limited to one project and the dashboard and insight scopes. Revoke
  it afterwards.
- Run one apply at a time. If it times out, run it again; it picks up where it
  stopped.
- Don't remove the `spendly:` tags in PostHog. They mark which charts we own.
- Tests use a fake PostHog, so open every chart after applying.

## Testing with synthetic data

Use only a PostHog project with no real people in it, never the production one.
Create one new UUID for
`POSTHOG_SYNTHETIC_SUBJECT` and keep it until cleanup is confirmed.

```sh
pnpm analytics:verify --apply --ingest
pnpm analytics:verify --apply --cleanup
pnpm analytics:verify --apply --check-cleanup   # later, once PostHog finishes
```

- Never ingest twice with the same UUID, even after a timeout. Events can arrive
  after the check gives up.
- Always clean up, including after a failure. PostHog deletes only events it had
  already stored, so late ones may need a second cleanup.
- An accepted deletion request isn't finished. Wait for `--check-cleanup`.

For checks in a real browser, see the
[browser privacy tests](../apps/web/e2e/README.md).

## Deleting someone's data

Settings deletes analytics data only. For a whole account, use Clerk's account
deletion, which calls the signed webhook. Never delete just the Convex user row:
linked records would be left behind.

Jobs retry by themselves and can take days, because PostHog deletes in batches.
A **blocked** job says why: `configuration` is a missing key or project ID,
`vendor` is an outage or a rejected key, and `verification` means PostHog's answer
didn't prove the data is gone, often because it has no profile. Fix the first two
and the job carries on by itself.

For `verification`, first check the project ID is right. A missing profile doesn't
prove the events are gone. Check in PostHog that no linked data remains, including
older profiles, and save evidence without personal data. Only then run the
internal `analyticsDeletion:confirmNoLinkedData`.
