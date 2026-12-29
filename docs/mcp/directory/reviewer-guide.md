# Reviewer access and test plan — provisioning pending

**No reviewer account, credentials, environment or live test run exists by virtue
of this document.** Obtain explicit authorization, named owners and an approved
production/review target first. No secret belongs in Git, this draft, host prompts,
URLs, public tickets or recorded screenshots/video. Use the vendor's approved
private review fields/secret channel when an authorized human supplies access.

## Dedicated account prerequisites

- Provision a dedicated Spendly/Clerk identity through an approved human process,
  never an MCP auto-provisioning workaround. Use only synthetic data, with no
  customer/employee identity, notes or financial accounts. Restrict permissions
  and keep unrelated users/tenants inaccessible.
- Configure a reviewer sign-in path that satisfies current vendor requirements.
  OpenAI currently requires immediate sign-in without MFA approvals, email/SMS
  codes, magic links or private-network access. Do not disable security for all
  users or change Clerk configuration without separate authorization. If the
  approved setup cannot meet this safely, mark review BLOCKED, not verified.
- Name the reviewer-login URL, workspace/setup instructions and account owner;
  deliver credentials privately and verify access before submission. Rotate or
  revoke reviewer access after review under the agreed incident/retention plan.
  This repository deliberately contains no credential placeholders to fill in.
- The current trusted browser must establish the actual signed Clerk issuer/
  `azp` and existing-user boundary. A synthetic `withIdentity` test is not proof.
  Verify original opaque credentials through deployed HTTP and ordinary RPC
  rejection; do not add providers or repurpose CLI credentials to make review pass.

## Synthetic dataset specification — do not run automatically

Prepare via separately authorized setup only. Record actual generated IDs in the
reviewer's private working context; do not put them in public listing materials.

1. USD as a known future default and a saved IANA timezone, with January and
   February 2026 end-exclusive review cycles. Use explicit dates in the cases so
   the test is repeatable regardless of the calendar date.
2. Visible and hidden categories, an uncategorized expense, a missing plan, a
   verified zero plan, and an over-budget verified plan. Include duplicate
   normalized category names only where intentional; comparisons must disclose
   merging/source IDs, not invent identity equivalence.
3. Known snapshotted expense/plan units with an exact 0.10 + 0.20 example. If an
   authorized negative test needs unknown historical units, isolate those records
   and expect an honest money error, not reinterpretation from current settings.
4. A synthetic active account and archived account with verified persisted units,
   opening ledger evidence, explicit default state and an unrelated synthetic
   second user for tenant-denial probes. No live banking or real money.
5. Read-only and ordinary-write connection runs independently; grouped high-impact
   scope only after policy approval and an explicit allowance for each tested
   effect. No actual deletion/archive/transfer is authorized by a draft prompt.

## Test and record

Use the five positive and three negative scenarios in [`draft.json`](draft.json).
They are a review plan, not successful traces. On each actual host, record owner,
date, immutable release/config reference, negotiated protocol/client surface,
preconditions, expected/observed tools/results, sanitized proof and remaining
failures using [acceptance](../acceptance.md). Vendor review may require every
enabled tool, not just these eight representative scenarios. Do not attest to
having tested tools that are still disabled or blocked.

D04 is a controlled ordinary write: review `currency: "USD"`, the explicit date,
`accountId: null` and `categoryId: null`, then commit the returned same ID only if
the actual approved request authorizes it. Deliberately discard a successful reply
in an authorized recovery run, retrieve status and prove no duplicate effect.
A failure/cancellation of a later independent batch member never rolls back an
earlier committed member. Use exact safe outcomes, not only a connected badge.

D05 is **preview only**. The browser approval screen must disclose exact effects,
connection, warnings, revision/snapshot and expiry. Opening/approving is not commit.
If an authorized reviewer separately tests commit, require current grouped scope,
original connection and single-use approval; test denial/expiry/staleness without
fallback to ordinary writes. Preparation lasts ten minutes, approval at most five
minutes within it. Reviewer access is not blanket authorization for high-impact
financial operations.

Finally test Spendly revocation and host disconnect, metadata refresh, fresh/missing
Spendly user/setup, unsupported/unsafe requests and both-host availability. Record
actual review feedback, approval and publication separately. Neither a submitted
application nor a local SDK fixture is a published listing. Follow-up operations,
cleanup of synthetic financial records and recording media also need authorization.
