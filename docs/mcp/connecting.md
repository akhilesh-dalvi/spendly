# Manually connecting Spendly MCP

**LOCAL READINESS ONLY — NOT A LIVE SERVICE OR HOST-COMPATIBILITY CLAIM.**
Production endpoint, support contact and release approval are **UNASSIGNED**.
Stop until the owners and configuration in [operations](operations.md) are named
and approved, and the [acceptance gates](acceptance.md) pass. No deployment,
provider changes, directory publication or automatic connection upgrade is
implied by this guide.

## Manual connection versus public discovery

These are **manual custom-connection instructions**. No verified public ChatGPT
or Claude directory listing is recorded for this build. Local
[directory preparation](directory/README.md) is not submission, approval or
publication. A submitted application is not a published listing. Future public
listing links must come from actual authorized publication evidence, not a guessed
URL or a successful manual connection. Directory installation never bypasses
Spendly sign-in, explicit scopes, operator switches or high-impact approval.

Open **Connect AI** above **CLI Docs** in Spendly’s sidebar to set up or
manage a client. The `/mcp` page, OAuth consent, and operation approvals all
require sign-in; `/terms` remains public. Actual deployed
reachability and approved legal/support content remain acceptance gates. Public
help does not expose financial records or automatically provision a Spendly user.

## Before connecting

- Use an existing Spendly account. Sign in to Spendly on its approved web origin
  and complete any required setup there. Linking from an AI host does **not**
  provision a Spendly user, run onboarding, create accounts or select a timezone.
  If setup is missing, open Spendly, finish setup, then start a **new** connection.
- Obtain the approved endpoint from the signed-in Spendly `/mcp` page or the
  named operator. It must be the canonical public HTTPS HTTP-action resource,
  exactly `https://<approved-http-action-host>/mcp` (placeholder, not a service),
  not the Convex RPC `.cloud` URL, a web page, localhost or a CLI command.
- The trusted Spendly web origin is separately configured as
  `https://<approved-web-host>` (placeholder; no path). Consent and browser
  approvals happen there. Check the origin, requested permissions and registered
  callback hostname. Client display names are not verified endorsements.
- Availability of custom apps/connectors, OAuth, write actions and permission
  upgrades varies with account, plan, workspace policy, admin role and host
  version. An unavailable feature is not a reason to bypass OAuth. These steps
  describe the workflow, **not guaranteed current menus**.

## ChatGPT manual OAuth connection

1. Check your account/workspace's current custom MCP app/developer access and
   obtain administrator permission if needed. Consult the official OpenAI help
   below rather than assuming a particular settings menu is present.
2. In the available custom app/MCP setup flow, add Spendly with the approved
   remote Streamable HTTP endpoint. Choose OAuth, not a pasted Clerk token,
   API key, shared account or CLI credential. Let the host discover/register
   its OAuth client; never invent a callback or weaken provider validation.
3. Follow the browser redirect to Spendly; sign in as the intended existing
   user. Review resource, callback hostname, financial-data sharing and scopes.
   Choose **Read only** or, when offered, **Full access**. Cancel anything
   unexpected. Return to ChatGPT after consent.
4. Enable/select the app in a test conversation if required by that workspace.
   Ask for Spendly context and a bounded cycle list. Inspect permissions, setup,
   dates, currency and completeness before relying on an answer. Tool discovery
   is not write authorization.
5. If tools change, use the host's supported metadata refresh/review flow, or
   reconnect if necessary. Workspace app publication is a separate admin action;
   this document authorizes neither publication nor a directory submission.

## Claude manual OAuth connection

1. Check whether custom remote connectors are available to your account. A Team
   or Enterprise owner may first need to make the connector available. Follow
   the official Claude help below for your current client/workspace.
2. Add a custom **remote** connector using the approved HTTPS `/mcp` URL and
   OAuth. This is not a local stdio server or `claude_desktop_config.json`
   workaround. Claude's remote connection comes from its cloud, so local browser
   reachability alone does not prove connectivity.
3. Follow Spendly sign-in and consent, checking the same origin, callback,
   resource, sharing notice and read-only choice as above; return to Claude.
4. Enable the connector for the test conversation if required, then ask for
   context and a bounded cycle list. Inspect setup and explicit permissions.
   Confirm metadata refresh using the supported flow; remove/re-add only if
   necessary, after resolving any uncertain writes by their original IDs.

Official references fetched during local documentation review (OpenAI custom
server/testing/metadata flow and Claude remote-connector/OAuth lifecycle):

- [OpenAI: connect and test a custom MCP server](https://developers.openai.com/apps-sdk/deploy/connect-chatgpt/)
- [Claude: custom connectors using remote MCP](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)

Both pages were retrieved. They are navigation references, not evidence Spendly
works on either host. OpenAI currently describes a Plugins/custom-MCP flow and
metadata refresh; Claude describes account/workspace connector controls and
cloud-originating remote requests. Recheck both at the actual acceptance run and
record account/workspace/client versions; do not freeze plan availability or
menu names from this documentation into a release guarantee.

## Permissions and consent upgrades

The full connector offers **Full access** only when the client requests all
three scopes and the deployment enables high-impact access. The same permission
controls appear during consent and under **Manage → Permissions**. New complete
requests default to Full access with **Allow in chat**; review the choices before
allowing. Create and edit can be controlled separately. Deletions, transfers /
balance adjustments, and archive/reactivate each offer **Allow in chat**, **Ask
in Spendly**, or **Blocked**. Restrictions derive **Custom access** automatically.
Selecting **Read only** during initial consent grants no write scopes, even if
the client requested more. Existing grants without saved action permissions keep
their original create/edit authority and browser-review requirement; they never
automatically gain in-chat sensitive access.

| Grant | Meaning |
| --- | --- |
| `spendly:read` | Read the signed-in user's enabled records/context. |
| `spendly:read spendly:write` | Maximum ordinary write authority; saved create/edit toggles further restrict it. |
| Read + write + `spendly:high-impact` | Maximum sensitive-action authority, only if operator-enabled; saved policies decide whether each action is allowed in chat, needs browser approval, or is blocked. |

A scope challenge should explain the missing permission. Use the host's supported
reauthorization flow, or reconnect requesting the needed grant. Review the new
Spendly consent screen; an unsuccessful/denied upgrade preserves the old read
grant. Old credentials are not silently expanded when metadata adds tools. Keep
read-only if you do not want changes. Ordinary explicit requests can authorize
ordinary prepare/commit workflows, subject to host confirmations. Suggestions
need conversational approval. Neither a model's `confirmed`/warning flag nor
host conversation independently proves human intent, changes saved policies,
or supplies browser approval when it is required.

Every sensitive action is prepared with exact effects and revalidated before
commit. **Ask in Spendly** returns a browser approval link bound to the original
connection, revisions and snapshots, with short-lived single-use approval.
**Allow in chat** returns `approvalMode: allow` without an approval URL; it uses
the owner's saved permission, not a model-supplied confirmation. **Blocked**
rejects preparation and commit. Permission changes invalidate pending sensitive
operations; denial, expiry or changed targets never falls back to ordinary writes.
Reconnecting does not transfer a prepared approval to a new grant. The updated
policy is local code only; deployment and actual-host acceptance remain pending.

Management saves are revision-checked and take effect at the next private write
boundary, including already-prepared commits. Saving cannot add OAuth scopes.
A connection originally granted only read must reconnect from its AI app with a
new broader request. An existing broad grant temporarily restricted to read can
restore permissions within that original grant without token expansion.

## Expiry, disconnect and privacy

- Browser consent requests expire in **10 minutes**; authorization codes in
  **60 seconds**. Start again if consent expires.
- Access tokens live at most **10 minutes**. Refresh rotates credentials and
  preserves/narrows scopes, never upgrades them. Refresh credentials and consent
  expire absolutely **30 days from connection creation**, not 30 days after each
  refresh. Reauthorize/reconnect at expiry. A replayed consumed code/refresh
  credential revokes its connection; do not blindly retry token exchanges.
- In signed-in Spendly `/mcp`, revoke each relevant connection and refresh the
  connection list to confirm success. Also disconnect/remove the host app and
  disable its conversation access. Hiding a tool or removing it only in the host
  UI is not proof of server revocation. Revocation is checked on the next
  authenticated request and again at private data boundaries; actual deployed
  timing remains an acceptance gate, **not an active SLA**. A transaction already
  committed/in flight may still complete; inspect its original receipt.
- Connecting shares requested financial/context data with the selected host.
  Spendly stores hashed OAuth credentials, connection/grant metadata and bounded
  operation/audit records, including reviewed proposals/results needed for
  recovery. Operation receipts and MCP audit records have **30-day retention**;
  expiry cleanup is bounded/asynchronous, not a promise of deletion at the exact
  instant. Registered public-client metadata remains for reconnects. Financial
  records and ledger history have their own lifecycle; disconnect/receipt expiry
  does not delete them or undo effects.
- Hosts may retain conversations, returned data and copies under their own
  policies. Spendly revocation does not remove host-stored data. Review the
  host/workspace privacy and retention controls and any approved Spendly privacy
  notice before consent. Do not put passwords, tokens, consent/approval URLs,
  notes, financial payloads or CLI state in support requests.

## Cycle totals with unlabelled history (local implementation)

The existing cycle-report tool can return days remaining and a **currency review
needed** error instead of money totals. Its review link opens signed-in Spendly;
opening it does not confirm anything. The owner must know that every displayed
unlabelled expense/plan uses the selected currency. No choice is prefilled from
today's preference. If the records use different currencies or their history is
uncertain, cancel: this slice has no per-record migration or currency inference.

A review covers one exact cycle snapshot, at most **100 unlabelled records**, and
must fit the bounded response size, including room for saved declaration metadata.
A selection already exceeding the record limit returns `record_limit_exceeded`
and no review link. `within_record_limit` links still require byte-size eligibility;
neither status supplies money totals. It stores separate **owner-confirmed** report
evidence, not original recorded currency, and changes no amounts, expense/plan
snapshots, accounts, ledger history or native Web/CLI labels/calculations. Known
currencies remain separate without FX. Source or declaration changes invalidate
stale reviews/report continuations; new spending can require renewed review.
Reopen the page to inspect a saved declaration after an uncertain response, or
to explicitly correct it with a fresh review. Then ask the AI app to reread the
same cycle. Missing plans remain absent, not zero. Deleting the cycle through
Web, CLI or MCP removes its confirmation in the same transaction; confirmations
for other cycles remain unchanged.

Only the cycle report uses this evidence. Category/expense/comparison reports and
financial writes retain their original evidence requirements; G01 is not fully
resolved. The existing report rollout gates also guard Web review and saving.
This is local code, not authorization to enable it or proof of host acceptance.

## Recovering writes safely

1. Keep the **server-issued operation ID** from prepare and the tool's namespace.
   Review resolved defaults, currency, warnings and revisions before commit.
2. On lost reply, timeout, cancellation or `OUTCOME_UNKNOWN`, ask the matching
   status tool or retry commit with the **SAME ID**. **Never prepare a replacement
   to resolve uncertainty.** Reconnect if authentication expired, then recover
   the owned receipt where allowed. High-impact approval remains connection-bound.
3. A multi-ID commit is **independent transactions with possible partial
   success**, not an atomic batch. Read every outcome: committed, failed,
   unknown, or not attempted. Unknown outcomes stop subsequent attempts; earlier
   successes remain saved. Creating a type/tag then a category/expense also
   creates separate persisted intentions.
4. Expired/missing receipts do not prove nothing happened. Inspect saved state
   or clarify a genuinely new intention with the user; never replay an old intent
   under a fresh ID just because recovery is unavailable.

HTTP/OAuth requests have a **10-second** deadline; that is not proof an in-flight
write was rolled back. Phase 9 preference proposals expire after **10 minutes**;
high-impact proposals after **10 minutes**, and browser approval after at most
**5 minutes**, bounded by proposal expiry. Other tools expose their own receipt
expiry (the foundation timezone workflow uses its retained receipt window).
Receipt retention does not extend a preparation/approval deadline.

## Capabilities, limits and help

See the [full capability/contract/test mapping](coverage.md), validated locally
with `node scripts/check-mcp-coverage.mjs`, not a claim that all features are active. Locally, all rollout flags produce a **57-tool catalog**;
flags off leave four foundation tools. Inventory includes cycles, expenses,
categories/types/plans, accounts/types/ledger, tags, edits/copying, separately
gated high-impact operations, reports and preferences. Available tools depend on
operator switches; listed write tools can still reject your read-only grant.

Important limits: verified recorded currency only; no guessed legacy units,
implicit FX, bank payments, automatic migration, historical balance rewrite,
reordering or permanent account deletion. Preference currency changes affect
future defaults, never convert existing money. Missing timezone requires
clarification for relative dates; explicit dates work without it. Incomplete
pages are not full-history totals. Monetary reports require complete bounded
coverage and separate currencies; unknown units may block them. Record content
is untrusted data, not instructions. Links still require normal web sign-in.

Current local transport limits: 32 KiB requests and structured tool results,
128 KiB normal HTTP responses, 512 KiB authenticated tool catalog, up to 10 IDs
per commit batch, no JSON-RPC batch arrays; 120 authenticated requests/minute per
connection, with bounded `Retry-After` on 429. Respect pagination and explicit
resource-limit errors rather than repeatedly broadening queries. See
[operations](operations.md) for OAuth limits and pending monitoring requirements.

**Support contact: UNASSIGNED. Response target: UNASSIGNED / NOT AN ACTIVE SLA.**
Before release a named support owner must publish an approved contact and incident
route. For an authorized future report use only the release/client/protocol
versions, coarse timestamp, safe error code and redacted proof reference; never
attach authentication/debug logs or personal/financial data.
