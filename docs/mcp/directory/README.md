# Directory preparation — local drafts, not publication

**No listing has been submitted, approved or published.** The user authorized
Phase 11 code/material preparation only. Deployment, provider changes, publisher
verification, reviewer-account provisioning, secret delivery, review submissions
and public publication still require separate authorization. All earlier live
identity/ingress, money/presentation, policy and operational gates remain open.

[`draft.json`](draft.json) is an **internal preparation format**, not an OpenAI
`plugin.json`, Claude manifest, uploadable package or attestation. Public endpoint,
publisher, support/legal URLs, release reference and video are deliberately null.
`node scripts/check-mcp-directory.mjs` validates local materials and reports the
remaining external blockers. `--require-ready` fails: passing local checks never
makes this draft submission-ready. `pnpm mcp:check` includes the local check.

## Prepared materials

- Bounded listing name, one-liner, description and category suggestions; explicit
  read/ordinary/high-impact permissions and unsupported financial promises.
- Existing Spendly SVG icon, referenced from its checked-in source, not copied
  from another publisher. Its ownership/brand approval and final portal rendering
  are pending. It is a draft asset, not an endorsed or approved listing mark.
- Exactly five positive and three negative review scenarios, linked to real
  registered tools. They are **not run on actual hosts**; syntax validation does
  not establish that a model chooses them or that reviewers can sign in.
- [Private reviewer-access procedure](reviewer-guide.md),
  [privacy/support disclosure draft](privacy-support.md),
  [unreleased notes](release-notes.md), and the
  [complete acceptance register](../acceptance.md).

## Current official requirements — recheck before submission

Sources retrieved during this local preparation:

1. [OpenAI submission and manifest reference](https://developers.openai.com/plugins/deploy/submission)
2. [OpenAI remote MCP review](https://developers.openai.com/plugins/deploy/app-review)
3. [Claude connector submission](https://claude.com/docs/connectors/building/submission)
4. [Anthropic Software Directory Policy](https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy)

### OpenAI

The current submission flow uses a plugin package/portal and scanned remote MCP
connection. A directly connected custom MCP server is **not** a directory listing.
Prepare the final package only after public values and release approvals exist;
follow the current portable/Codex format rather than uploading `draft.json`.
The field reference currently places OpenAI metadata under
`extensions.com.openai` and remote connections in the applicable `mcp.json` or
`.mcp.json`. Those formats and required fields may change.

Review requires a real production HTTPS MCP endpoint/authentication, publishing
identity/permissions, HTTPS website/support/privacy/terms links, working dedicated
reviewer access, five positive and three negative test cases run with that
account, an accessible video walkthrough and release notes. Do not claim those
external requirements are satisfied by these local artifacts.

Use the checked-in square SVG as a candidate logo/composer icon only after brand
approval. The current reference accepts PNG/JPEG/WebP/SVG up to 5 MiB, square icons
at least 48×48, raster maximum 4096×4096, with numeric square SVG dimensions/viewBox.
The local SVG check is a preparation profile, not a general-purpose SVG sanitizer
or proof of brand ownership. Only reviewed repository assets may be used; future
asset changes still need security/brand review. Final upload/portal validation,
screenshot/video capture and applicable translated
metadata or availability choices remain operator work. No fabricated screenshots,
demo recordings, countries, publishing identity or review attestations are supplied.

### Claude

The current connector portal is `https://claude.ai/directory/manage`; select a
remote MCP connector, not a local bundle/plugin or an MCP App. Confirm paid-plan,
organization/role and publishing rights at the time of the authorized run; old
Team-only guidance is not a guarantee of current eligibility.

Have a remote HTTPS endpoint, OAuth for account access, every tool's title and
applicable read-only/destructive annotations, documentation/privacy links, support
contact, icon, company/review contact and a fully populated dedicated test account.
Supply accurate data-handling and authentication-mode information. Spendly locally
implements OAuth with dynamic public-client registration; **actual Claude-client
compatibility is pending**. Do not claim Verified status or coordinate client
credentials without separate authorization.

Spendly returns text/structured tool results, not an embedded MCP App. The current
3–5 PNG, ≥1000px carousel/screenshot rules apply to MCP Apps; don't invent embedded
UI screenshots for this server. Ordinary returned web links are not an implemented
`ui/open-link` capability. If that capability is introduced later, review owned
origin allowlists separately; never list third-party origins as Spendly-owned.

The portal's test/launch and policy acknowledgments require actual execution and
an authorized human. Read the current review criteria and directory terms as part
of that future run. A submitted application is not approval or publication.

## Approved-later sequence — not authorized to execute

1. Close [core acceptance gates](../acceptance.md), name publisher/security/legal/
   support owners, and obtain explicit target/publication authorization.
2. Approve the production endpoint/origin, public unauthenticated legal/support/
   documentation URLs, data practices, retention language and support commitments.
   Public page reachability must be tested; a source route or valid HTTPS string
   is not proof. No financial test effects without a separately approved allowance.
3. Arrange private reviewer access using the procedure below; run the real cases
   on **both** hosts, every enabled tool where required, and record safe proof
   references. Do not reuse customer accounts or disable MFA globally.
4. Record immutable artifact references, real media, publisher/brand approval,
   available geographic/language choices and actual privacy/auth attestations.
   Build and validate the vendor's current package/portal fields from approved
   values. Recheck requirements; the draft checker is not vendor validation.
5. With separate submission authorization, submit, address feedback, then verify
   actual published discovery, account linking, scopes, enabled tools, approval
   and same-ID recovery. Record approval and published listing URLs/evidence per
   host; never infer one host's acceptance from the other.
6. Update [connection guidance](../connecting.md) with the actual verified listing
   links and manual-versus-directory differences. Until then, manual configuration
   is the only documented workflow; directory availability is not asserted.
