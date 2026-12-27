# Privacy and support copy — unapproved disclosure draft

**Not a published privacy policy, legal approval, active support contact or SLA.**
A named owner must validate actual deployment, processors, jurisdictions, purposes,
retention/legal obligations and contact details before publishing approved HTTPS
pages. No production/support URL or email is invented in the draft manifest.

## Facts to review against deployment

- An existing signed-in Spendly user consents to sharing requested financial data
  with the connected AI host. Read is the default; ordinary create/edit and grouped
  high-impact consent are explicit. Consequential operations also need exact-effects
  approval in the trusted signed-in browser, bound to the original connection.
- Returned context/records can contain financial amounts, dates, notes, names,
  categories, tags, account information and links. Record text is untrusted data,
  not an instruction. Tool availability depends on default-off operator switches.
- Spendly stores hashed opaque OAuth credentials and connection/grant metadata.
  Bounded operation proposals/results and minimal audit support review/recovery;
  they can include personal/financial data and are **not anonymous telemetry**.
  Credential hashing does not make the entire service anonymous or end-to-end
  encrypted. Do not promise data residency, training exclusion or certifications.
- Consent has an absolute thirty-day deadline; access tokens last at most ten
  minutes and rotating refresh cannot extend consent. Operation/audit retention
  is thirty days with bounded asynchronous cleanup, not instantaneous deletion.
  Some credential/client records have separate security/replay lifetimes. Review
  authoritative schemas/maintenance code and actual infrastructure retention.
- Financial entities and ledger history have their own lifecycle; disconnecting
  or expiring a receipt does not delete records or undo financial effects. This
  code does not establish a complete account-erasure workflow or legal retention
  schedule. A privacy owner must explain actual user rights and request handling.
- Revocation stops future authorized access, subject to in-flight effects. Hosts
  may retain previously shared conversations/data under their own policies;
  Spendly cannot retract those copies by revoking its token. Explain relevant
  third-party recipients, purposes and controls accurately, without inventing
  processor agreements or universal host-retention promises.
- Existing Clerk login and approved Convex/web hosting must be described as
  applicable. Deployed operational monitoring, subprocessors, access controls,
  backups and logs require real review; local privacy tests are not a deployment
  audit. Never enable raw authentication/body or financial-payload debug logging.

## Fields a responsible publisher must supply

All currently **UNASSIGNED / PENDING**: legal entity and publisher identity,
privacy contact, support contact/HTTPS page, applicable terms/privacy URLs,
data-controller/processor roles, purposes/legal bases where applicable,
jurisdiction/rights procedures, incident escalation and response commitments.
These are release blockers, not values to guess or placeholders to upload.

## Safe support instructions

Ask for a coarse timestamp, client/protocol and release version, safe error code
and non-sensitive reproduction steps. Never request passwords, access/refresh
credentials, token hashes, CLI state, authorization/approval URLs, raw headers,
notes or financial payloads in a public ticket/chat. A server-issued operation ID
is private recovery context: use it only through the owner's authenticated
Spendly workflow or an explicitly approved private support process.

For uncertain writes, preserve the original operation ID and use matching status
or same-ID retry; no replacement preparation and no blind money reversal. A
missing/expired receipt does not prove no effect. For high-impact approval,
reconnecting cannot consume another connection's pending approval. Refer to
[recovery](../connecting.md#recovering-writes-safely) and
[rollback](../operations.md#rollback-and-revocation--approvalrehearsal-pending).

No response-time, availability or reimbursement guarantee is active. Publish
support commitments only after the named operator accepts staffing and escalation.
