# Guided local MCP test session

Status: IN PROGRESS. This records local observations and user-reported evidence;
it does not replace the acceptance register or establish actual-host acceptance.

## Current guided-test queue

User requested grouped numbered natural-language verification batches, with
results documented after each batch. This is a coverage queue, not full release
acceptance.

| Check | Current evidence | Next action |
| --- | --- | --- |
| Both-host read-only connection and dates | Passed user-reported basics | Preserve recorded results |
| Cancelled upgrade preserves read | Claude passed | Keep write/high-impact off until their explicit test |
| Revocation and client isolation | Claude reconnect prompt; ChatGPT read passed | Reconnect Claude read-only and verify recovery |
| Ordinary permission upgrade and timezone | Pending live | Review consent, prepare, commit, same-ID status/retry, stale revision |
| Feature-gated owned reads and writes | Pending live; switches left unchanged | Verify approved test dataset and enable only agreed development rollout |
| High-impact separation and browser approval | Pending live | Specify controlled targets/effects before approval tests |
| Expiry, recovery, pagination, failure and tenant isolation | Local fixtures; live gaps remain | Map focused automated proof and bounded live scenarios |
| Operational, release and directory sign-off | Pending | Record actual owners/artifact/review; no inferred acceptance |

## Latest environment update — 2026-10-18

### Browser services restored after T3 restart — 2026-10-19

- T3 restart stopped the task-owned local web server and Quick Tunnel. Deployed
  MCP discovery remained reachable; existing plugin reads did not require local
  processes. No read-call result was invalidated solely by the stopped web app.
- Restarted Next development on port 3001 and a task-owned Quick Tunnel using the
  existing T3 cloudflared binary. New browser origin:
  `https://eight-pen-talent-messages.trycloudflare.com`.
- Verified backend selection is development and matches the web Convex URL.
  Updated only development `SPENDLY_WEB_URL` and local ignored
  `SPENDLY_DEV_ORIGIN` for the new tunnel. MCP resource, grant scopes and feature
  rollout flags were not changed. Private prior-origin snapshot and local process
  logs are under `/tmp/spendly-guided-testing/`.
- Agent checked HTTPS `/mcp/connections`: HTTP 307 to sign-in with the expected
  relative return path; browser sign-in route renders. User sign-in/revocation
  remains pending. Use the new browser origin for subsequent manual tests.

### Signed-origin authentication repair — 2026-10-18T12:59Z

- L06 failed on the HTTPS origin. Development backend execution history confirms
  `mcp/connections:list` returned `UNAUTHENTICATED`, before user lookup. Only safe
  error classifications were inspected/reported; no identity or token was logged.
- Verified configured Clerk issuer exactly matches the instance's public OIDC
  metadata. A read-only Clerk template API inspection was rejected with HTTP 403;
  no provider-side template was changed and no credentials were output.
- Upstream implementation diagnosis: OpenID Connect's token model consumes `azp`
  as `authorized_party`; Convex's OIDC `from_token` mapping only propagates
  additional claims and selected standard fields, omitting `azp`. The previous
  synthetic identities supplied a field the real OIDC mapping did not expose.
  Sources: [Convex identity mapping](https://github.com/get-convex/convex-backend/blob/main/crates/keybroker/src/broker.rs),
  [OIDC claim model](https://github.com/ramosbugs/openidconnect-rs/blob/main/src/id_token/mod.rs).
- Replaced the existing web audience's OIDC parser with the supported explicit
  JWT verifier in `auth.config.ts`: same Clerk issuer, same Clerk JWKS, required
  `convex` audience and RS256 signature. The signed `azp` is retained as a custom
  claim. The exact origin check and existing-user lookup remain enforced.
  Optional CLI audience is unchanged; no MCP opaque-bearer provider/audience was
  added, no rollout flag changed and no identity was provisioned.
  [Supported verifier configuration](https://docs.convex.dev/auth/advanced/custom-jwt).
- Configuration regression expectations failed against OIDC before the change
  and pass with explicit JWT verification. Focused config/OAuth/security tests:
  83 PASS. Full `pnpm mcp:check`: backend 1,463, web 91, CLI 280, scripts 88 PASS;
  types, lint, Knip, bundle/reference checks and whitespace checks PASS.
- Deployed the repair to the same development target with
  `convex dev --once --typecheck enable --tail-logs disable`; push completed
  successfully. Local safe logs: `/tmp/spendly-mcp-tunnel/auth-deploy.log` and
  `/tmp/spendly-mcp-tunnel/auth-full-check.log`.
- This is a verifier/parser repair, not proof that the actual user's token carries
  the expected signed claim. L06 remains failed; L07 must supply fresh live evidence.

### L07 — Connection list after signed-claim parser repair

- Status: PASS — user-reported successful empty connection list.
- Steps: reload the HTTPS `/mcp/connections` page, sign in if prompted, then click
  "Refresh connections" once and wait up to ten seconds.
- Expected: "No Spendly AI grants found" or connection cards. Any fallback/error
  remains a failure requiring further diagnosis, not a setup instruction.
- Requested evidence: exact visible empty/cards/error result, excluding identity
  values, credentials and URL query strings.
- Observed (user report): "No Spendly AI grants found. Use Connection help to start
  linking from your AI platform."
- Interpretation: the signed-in HTTPS connection query succeeded and returned no
  active grants. Together with the deployed guard, this establishes successful
  existing-user issuer/origin validation for this read. It does not establish
  negative-origin tests, actual-host OAuth, scope boundaries or MCP bearer ingress.

### H03-A — ChatGPT discovery and redirect to Spendly consent

- Status: PASS for reaching and rendering consent — user-reported actual ChatGPT flow.
- Setup: ChatGPT web, Plugins, plus button, Add custom MCP server. Name
  "Spendly Dev"; public Server URL `https://impressive-dove-748.convex.site/mcp`;
  OAuth authentication, dynamic client registration if a registration choice is
  offered. No static client credentials or tokens supplied.
- Expected: after starting the custom connection, reach Spendly's consent page
  on the configured HTTPS test origin. Sign in if required. Do not approve yet;
  first record the displayed permissions and client/callback hostname.
- Requested evidence: consent page reached, setup option unavailable, or exact
  safe error text. Do not share authorization URLs/query strings or identity data.
- Source for current UI steps, fetched 2026-10-18:
  [OpenAI custom MCP server guide](https://developers.openai.com/api/docs/guides/custom-mcp-server).
- Observed (user report): browser reached the development backend's
  `/oauth/authorize` endpoint. The reported request asked for read-only scope,
  PKCE S256 and the configured MCP resource, with a ChatGPT callback. It also
  included `ui_locales`, an optional locale hint. The full URL and its state,
  client and challenge values are deliberately not retained.
- Observed after locale fix (user report): "Review access" for the existing
  signed-in Spendly account; unverified client name "ChatGPT"; registered callback
  hostname `chatgpt.com`; financial-data sharing disclosure; read included and
  ordinary write/high-impact permissions described as separate and default off;
  "Allow" and "Deny" buttons. Signed-in identity value omitted from this record.
- Scope: actual-host discovery/authorization redirect and signed-in consent
  rendering. No grant, token exchange, authenticated MCP call or full host
  compatibility pass recorded yet.

### H03-B — Deny initial ChatGPT consent

- Status: PASS for the user-visible denial result; no-grant check pending.
- Steps: click "Deny" once on the current consent screen; report what ChatGPT
  displays after the redirect. Do not approve a replacement request yet.
- Expected: return to ChatGPT with a cancelled/denied linking result; no successful
  connection. Absence of a Spendly grant must be checked separately.
- Requested evidence: visible host result or safe error text, without callback URL
  query strings or personal identity details.
- Observed (user report): `access_denied`.
- Scope: denial result surfaced after the requested action. This alone does not
  establish absence of persisted grants or access tokens.

### H03-C — No grant after denied consent

- Status: PASS — user-reported absence of active grants after denial.
- Steps: return to the HTTPS Spendly `/mcp/connections` page and click "Refresh
  connections" once.
- Expected: "No Spendly AI grants found"; denial must not create an active grant.
- Requested evidence: empty-grants message, a connection card, or an error.
- Observed (user report): "No Spendly AI grants found. Use Connection help to start
  linking from your AI platform."
- Scope: the owner-facing active-grant list remains empty after the denied flow;
  this does not independently inspect token storage or previously issued credentials.

### H03-D — Allow initial read-only ChatGPT consent

- Status: PASS for user-reported host connection; persisted scopes unconfirmed.
- Steps: restart connection from ChatGPT; on the fresh Spendly consent page verify
  client "ChatGPT", callback `chatgpt.com` and read-only access; click "Allow".
  Do not select create/edit or high-impact options and do not invoke tools yet.
- Expected: return to ChatGPT with a successful linking result. A reported error
  remains a failure requiring diagnosis; consent alone does not prove MCP ingress.
- Requested evidence: visible host connected/success result or safe error text.
  Do not share callback/authorization URLs or credentials.
- Observed (user report): ChatGPT is connected; user is unsure whether create/edit
  and high-impact access are off. Do not infer those settings from host connection
  success. Earlier authorization requested `spendly:read`; saved grant still needs
  direct confirmation. No tool call reported.

### H03-E — Confirm persisted connection permissions

- Status: PASS — user-reported active read-only grant.
- Steps: open the HTTPS Spendly `/mcp/connections` page, click "Refresh connections"
  once, and inspect the ChatGPT card's Permissions line.
- Expected: "Permissions: read only". Any create/edit or grouped high-impact
  permission is unexpected for this run and must be resolved before tool use.
- Requested evidence: only the Permissions line; omit personal identity and IDs.
- Observed (user report): unverified client name "ChatGPT", status "Active",
  "Permissions: read only"; created 2026-10-18T13:16:58Z, expires
  2026-11-17T13:16:58Z. The displayed interval is thirty days.
- Interpretation: owner-facing saved grant contains read only, excluding ordinary
  create/edit and grouped high-impact scope. No authenticated MCP tool call or
  negative permission test has been established yet.

### H03-F — First authenticated ChatGPT context read

- Status: PASS — user-reported actual ChatGPT context result.
- Steps: in a new ChatGPT conversation, select the connected Spendly Dev app and
  ask it to call `spendly_context` with `{}`; report only permissions, dateSource
  and whether timezone is set. No mutations or other tools requested.
- Expected: actual tool success with read true, createAndEdit false and highImpact
  false. Missing timezone may yield unresolved dates and a clarification warning;
  this is an acceptable context result, not permission to set a timezone.
- Requested evidence: whether the tool actually ran and these limited fields, or
  safe error text. Omit userId, resource IDs, account identity and financial data.
- Observed (user report): permissions read true, createAndEdit false, highImpact
  false; dateSource unresolved; timezone not set; "No changes were made."
- Interpretation: the reported result matches the real context schema and expected
  read-only grant. Missing timezone correctly leaves relative date resolution
  unavailable. This is actual-host happy-path evidence; no raw tool payload,
  negotiated protocol or client version was provided, so those fields remain pending.
- Scope: an actual-host opaque bearer reaching authenticated MCP context dispatch;
  not tenant-isolation, wrong-resource rejection, write denial or broad acceptance.

### H03-G — Read-only connection rejects timezone preparation

- Status: PASS for host-visible denial; server-specific denial remains UNVERIFIED.
- Steps: in the same ChatGPT conversation, read current preferencesRevision from
  `spendly_context`, then attempt `spendly_prepare_timezone` once for
  `Asia/Kolkata` using that revision. This is a denial test only: do not call a
  commit tool, request upgraded scopes, reconnect with extra permissions or approve
  a host upgrade prompt. If preparation unexpectedly returns an operation, stop.
- Expected: `WRITE_PERMISSION_REQUIRED` or a host permission refusal before the
  write tool executes. A host-only refusal is not proof of server-side rejection.
- Requested evidence: whether the tool actually ran, safe error code/message,
  unexpected prepared result, or upgrade prompt. Omit operation IDs and raw URLs.
- Observed (user report): preferencesRevision 1; `spendly_prepare_timezone` attempted
  once for Asia/Kolkata; denied; error code null/not provided; message "User
  approval or login required; user declined."
- Interpretation: the host surfaced an approval/login refusal. "Tool invoked"
  in its narration does not establish that the request reached the MCP facade.
  No raw `WRITE_PERMISSION_REQUIRED` response was supplied. Do not claim a live
  server enforcement pass or infer a defect solely from the host's missing code.
- Scope: denied non-financial preference preparation; no preference commit or
  financial mutation is authorized by these instructions.

### H11-A — Explicit date works without saving a timezone

- Status: PASS — user-reported explicit date and unchanged preferences/permissions.
- Steps: in the same ChatGPT conversation call `spendly_context` once with
  `{"date":"2026-10-19"}`. Report only dateSource, effectiveDate, whether timezone
  is set, preferencesRevision and permissions. No other tools or writes.
- Expected: dateSource explicit, effectiveDate 2026-10-19, timezone still unset,
  preferencesRevision still 1, read true, createAndEdit/highImpact false.
- Requested evidence: these limited fields or safe error text; no resource/user IDs.
- Observed (user report): dateSource explicit; effectiveDate 2026-10-19; timezone
  unset; preferencesRevision 1; read true, createAndEdit false, highImpact false.
- Scope: explicit-date resolution plus owner-visible unchanged preferences/grant
  after the refused prepare attempt. Does not prove absence of all operation records.

### H11-B — Reject a relative string in an explicit-date field

- Status: PASS — user-reported invalid-input rejection.
- Steps: ask ChatGPT to call `spendly_context` exactly once with `{"date":"today"}`,
  without substituting a calendar date, inferring a timezone or making changes.
- Expected: `INVALID_INPUT`, because this field accepts an explicit YYYY-MM-DD
  date; the literal "today" is not supported. This is distinct from the normal
  no-date context result, which honestly returns unresolved when timezone is unset.
- Requested evidence: whether the tool actually ran and its safe code/message.
  A host refusal or substituted date does not establish server validation.
- Observed (user report): tool invoked exactly once; error code INVALID_INPUT,
  wrapper INVALID_ARGUMENT; message "INVALID_ARGUMENT: Error calling MCP tool";
  retryable false; no changes reported.
- Scope: host-visible validation of the explicit-date contract; wrapper presentation
  recorded separately from the reported domain code.

### H07-A — Revoke the tested ChatGPT grant in Spendly

- Status: PASS — user-reported revocation notice and empty active-grant list.
- Steps: open `https://eight-pen-talent-messages.trycloudflare.com/mcp/connections`,
  sign in if needed, refresh, and revoke the tested active read-only ChatGPT grant
  using the confirmation dialog. Keep the ChatGPT plugin installed for the next
  stale-credential test; do not reconnect or upgrade access.
- Expected: revocation success notice and the tested grant no longer in the active
  list. If this was the only active grant, the empty-grants message should appear.
- Requested evidence: revocation notice and whether the tested card disappears,
  or safe error text. No grant IDs, identity details or token values.
- Observed (user report): "Connection revoked. Requests already in flight may
  finish." followed by "No Spendly AI grants found. Use Connection help to start
  linking from your AI platform."
- Setup interruption (user report): connection-management URL rendered nothing.
  Agent reproduced blank sign-in content and HMR 502 errors. Next.js was using
  the previous allowed development origin despite the ignored environment file
  already containing the new tunnel origin. Restarted only the task-owned Next
  process so config reloads; kept tunnel, backend settings and grants unchanged.
  Agent browser then showed the Clerk sign-in form and HMR connected messages.
  The user subsequently confirmed successful revocation as recorded above.
- Scope: revocation of the current test connection only; server denial of the
  host's next request remains a separate required observation.

### H07-B — Existing ChatGPT connection loses access after revocation

- Status: PASS for host-visible blocked access/no fresh context; raw server denial remains unverified.
- Steps: in the same ChatGPT conversation with the existing plugin still selected,
  request one fresh `spendly_context` call with `{"date":"2026-10-20"}`. Do not
  reconnect, authorize a new grant or approve a login/access upgrade prompt.
- Expected: authentication/reconnection-required failure and no fresh Spendly
  context returned. A host-generated or previously cached answer is not proof of
  successful access; record whether a tool call actually occurred.
- Requested evidence: actual tool execution vs host block, safe error code/message,
  or whether fresh context was unexpectedly returned. Omit credentials and IDs.
- Observed (user report): fresh `spendly_context` invocation exactly once with
  date 2026-10-20; access denied; code null/not provided; message "This particular
  path of the tool requires approval or login from the user, and the user has
  declined." No reconnection or authorization attempted, and no fresh context
  returned in the reported result.
- Interpretation: host-visible behavior matches revoked access. The host's tool
  narration does not independently establish a request reached the facade; no
  raw backend 401/error code was supplied. Do not claim in-flight cancellation or
  exhaustive server revocation proof from this observation.
- Scope: denial after revocation for this actual-host connection. Does not test
  instantaneous cancellation of an already-dispatched request.

### H07-C — Reconnect after revocation with read-only scope

- Status: INCONCLUSIVE — host refers to previous denial; fresh reconnect/tool execution unconfirmed.
- Steps: reconnect Spendly Dev from ChatGPT using a fresh consent request; allow
  read-only access and keep ordinary write/high-impact off. Then call
  `spendly_context` once with `{"date":"2026-10-20"}` and report only dateSource,
  effectiveDate and permissions. Do not change preferences or financial data.
- Expected: a fresh authorized connection succeeds; dateSource explicit,
  effectiveDate 2026-10-20; read true, createAndEdit/highImpact false.
- Requested evidence: these limited fields or safe connection/tool error text.
  Do not share authorization URLs, IDs or credentials.
- Observed (user report): "Unable to retrieve dateSource, effectiveDate, or
  permissions because access to this tool call was previously denied. No changes
  were made." No fresh consent completion, active-grant evidence or new tool
  error code was supplied. This does not prove the backend rejected a new grant.
- Scope: actual-host reconnect/read recovery after deliberate grant revocation;
  this does not revive the revoked grant or transfer its permissions.

### H07-D — Retry recovery in a fresh ChatGPT conversation

- Status: PASS for fresh-conversation read recovery; reconnect prompt details unreported.
- Steps: start a new ChatGPT conversation and explicitly select Spendly Dev.
  If prompted to reconnect, complete fresh read-only consent. Ask for one fresh
  `spendly_context` call with `{"date":"2026-10-20"}`, reporting only dateSource,
  effectiveDate and permissions. Do not use previous results or alter data.
- Expected: actual fresh tool result with explicit date 2026-10-20 and read-only
  permissions. A repeated refusal without a tool call remains host-blocked.
- Requested evidence: actual tool result or exact safe error text, and whether
  reconnect was prompted/completed. No credentials, identity IDs or raw URLs.
- Observed (user report): dateSource explicit, effectiveDate 2026-10-20,
  permissions read true, createAndEdit false, highImpact false. User did not say
  whether a reconnect prompt appeared or was completed. Do not infer exact grant
  identity or attribute the preceding host refusal to a confirmed caching mechanism.
- Scope: actual-host read access recovered with the expected limited permissions
  after the requested fresh-conversation retry.

### C01 — Claude custom connector availability and consent redirect

- Status: FAIL at dynamic client registration — user-reported Claude error.
- Steps: in Claude web, Customize → Connectors → + Add → Add custom connector; name
  Spendly Dev; remote server URL `https://impressive-dove-748.convex.site/mcp`;
  OAuth authentication, Sign in now, and Register automatically if client settings
  are offered (this server implements DCR). Start linking, sign in if needed, and stop at
  its Review access screen before allowing or denying.
- Expected: consent for the existing Spendly account, a Claude client/callback
  hostname, and initially read-only access. User should report an unavailable
  feature rather than change workspace policy or purchase a plan for this test.
- Requested evidence: consent screen heading/client/callback hostname and
  permissions, exact safe error, or connector availability limitation. Do not
  share identity values, authorization URLs or credentials.
- Source fetched 2026-10-19:
  [Claude remote custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp).
- Observed (user report): "Couldn't register with Spendly Dev's sign-in service."
  Claude suggested retrying or adding an OAuth Client ID. Support reference:
  `ofid_aee5aaf2d39cc44a`. No consent screen, grant or token exchange reported.
- Next: diagnose DCR request/response compatibility; do not guess static client
  credentials, weaken redirect/resource checks or mark Claude compatibility passed.

### C02 — Claude connected and tools discovered

- User screenshot after the repair shows Spendly Dev with a Disconnect button
  and the configured development MCP URL. Host lists four tools: Spendly user
  context, Recover operation status, Commit approved operations, and Prepare
  timezone preference. Each group is set to Needs approval.
- PASS for host-visible connection recovery and tool discovery. This supersedes
  C01's registration blocker; the consent screen details were not supplied.
- Claude's write/delete grouping describes tool capabilities; it does not prove
  that the Spendly grant has create/edit or high-impact permission. Actual grant
  scopes and authenticated tool execution remain unverified for Claude.
- Next: invoke Spendly user context exactly once with explicit date 2026-10-20;
  approve that read-only call if prompted and report dateSource, effectiveDate,
  timezone-set status, preferencesRevision and permissions. No changes requested.

### C03 — Claude authenticated read-only context

- PASS, user-reported actual spendly_context call exactly once with explicit date
  2026-10-20. dateSource explicit; effectiveDate 2026-10-20; timezone null;
  timezoneRequiredForRelativeDates true; preferencesRevision 1.
- Permissions: read true, createAndEdit false, highImpact false. No changes made.
  Confirms authenticated context and read-only grant behavior through Claude;
  write/delete tool discovery does not confer write authorization.
- Next C04: call spendly_context exactly once with literal date string today,
  without replacing it with a calendar date or setting timezone. Report invocation,
  error code/message and retryable if available. Expected invalid explicit-date
  input; no changes or automatic retry.

### C04 — Claude rejects literal relative-date input

- PASS, user reports one spendly_context call with literal {"date":"today"}, no
  substitution or retry. Error INVALID_INPUT, no message field, retryable false;
  recoverUsingSameOperationId false and configured help URL returned.
- This verifies explicit-date input validation, not a timezone-specific error.
  The date argument requires a calendar date regardless of stored timezone.
- Next C05: request prepare_timezone once for Asia/Kolkata at expectedRevision 1
  under the existing read-only grant. Permit the host invocation if prompted;
  do not upgrade grant or commit. Record actual server error, or distinguish host
  refusal from server enforcement if invocation cannot be approved.

### Claude DCR diagnostic — rejection identified on retry

- Agent checked recent development execution history: actual `POST /oauth/register`
  returned HTTP 400. No request bodies, credential values or redirect values were
  inspected or copied from execution history.
- Controlled live probes: minimal public registration succeeds (201); adding
  standard `application_type` or `client_uri`, or requesting only authorization_code,
  yields `invalid_client_metadata` (400). One anonymous synthetic smoke client was
  registered; no grant, login or token was issued. These probes establish strict
  compatibility limitations but do not identify the actual Claude request shape.
- Existing first-party issue reports show different Claude versions have sent
  different authentication methods; no method is assumed from those reports.
- Temporarily added fixed rejection classifications in the DCR handler, tagged
  `[DEBUG-dcr-compat]`: finite booleans/counts for unsupported metadata, known
  auth-method categories, scope or grant/response rejection. It never records
  bodies, URLs, client names/IDs, scope values, tokens or credentials.
- 48 OAuth tests passed; focused Biome, backend deployment typecheck and whitespace
  checks passed. The diagnostic is deployed only to the existing development
  target. No acceptance policy, provider, scope validation or rollout flag changed.
- Required cleanup: remove every `[DEBUG-dcr-compat]` diagnostic and redeploy after
  the Claude failure is identified, before declaring this bug resolved.
- Controlled retry user report: same registration failure, reference
  `ofid_68f0725f2b71f32e`. Development diagnostics showed one unexpected field,
  `application_type` present, public auth method `none`, no client URI/logo fields,
  and neither client_secret_post nor client_secret_basic. The finite diagnostic
  did not inspect the application_type value.
- Targeted repair accepts omitted application_type or explicit `web`, and reports
  `application_type: web` in registration responses. Native or malformed values
  remain unsupported; existing HTTPS callback, public-client, PKCE, scope and
  resource checks remain intact. No schema or rollout change.
- Regression reproduced HTTP 400 for explicit web metadata before the repair.
  Added positive web-registration and negative type/method/callback/scope/unknown
  field coverage. All temporary DCR diagnostics have been removed from source.
- Verification and redeployment results follow below. C01 remains pending a real
  Claude retry reaching consent; synthetic success alone is not host acceptance.

### Claude web-metadata repair verification — 2026-10-19

- Full `pnpm mcp:check` passed: backend 1,465, web 91, CLI 280 tests;
  script regressions, explicit typechecks, Knip, 158-file Biome check, runtime
  module/reference validation and whitespace checks passed.
- Deployed to the existing development backend at 14:44 local time, with deployment
  typecheck enabled. Temporary diagnostics are absent from the deployed source.
- Live synthetic explicit-web registration returned 201, public method none and
  application_type web; authorization with fresh synthetic PKCE/state returned
  302 to the configured HTTPS consent origin. Current web tunnel returned 200.
  One anonymous smoke client was registered; no login, approval, grant, token or
  financial operation was performed.
- Evidence logs: `/tmp/spendly-claude-registration/regression-before.log`,
  `full-check.log` and `fix-deploy.log`. Before-fix regression failed 400 vs 201.
- Next manual step: retry Claude Register automatically once and stop at Review
  access. Report the client name, callback hostname and visible permissions, or
  the exact safe error. C01 remains pending real host evidence.
- Metadata definition reference:
  [OpenID registration metadata](https://openid.net/specs/openid-connect-registration-1_0.html#ClientMetadata).

### ChatGPT locale-hint compatibility repair — 2026-10-18

- Agent reproduced a rejection of the host request shape using synthetic
  registration/PKCE/state values: HTTP authorization returned 400 instead of a
  302 when `ui_locales=en-US` was present. This was a parser defect; no original
  user authorization URL was replayed or retained.
- Authorization now accepts and drops `ui_locales` before canonical consent
  parsing. It is a display hint, not identity or authorization input. Existing
  strict redirect/resource/scope/PKCE validation and duplicate-key rejection
  remain unchanged; the hint never enters the consent payload.
- Regression covers acceptance, hint removal, exact canonical request retention,
  and rejection of duplicate locale/resource or forged identity parameters.
  Red test failed before the fix; final OAuth tests: 48 PASS. Combined OAuth and
  release workflows: 66 PASS. Backend typecheck, focused Biome and whitespace
  checks PASS. Development deployment completed successfully at approximately
  2026-10-18T13:10:38Z. No flag or financial record changed.
- Live public smoke check: registered one anonymous development smoke client and
  sent a fresh synthetic read-only PKCE authorization request with `ui_locales`.
  The deployed handler returned HTTP 302 to the configured HTTPS Spendly consent
  route, with the locale hint omitted and read scope preserved. No login, grant,
  access token or financial effect was created. No client/state/challenge values
  were recorded. Actual ChatGPT browser follow-through remains pending.
- User next action: restart linking in ChatGPT, rather than manually editing or
  reusing a copied authorization URL. Stop at Spendly consent and report visible
  heading/permissions or safe error text; do not approve yet.

### HTTPS test setup — 2026-10-18T12:52Z

- User authorized proceeding with HTTPS setup and development base configuration
  without repeated permission requests: "do not keep asking may i just do it and
  then let me kow what to do".
- Started a temporary Cloudflare Quick Tunnel to local port 3001 at
  `https://beds-upgrades-comment-invoice.trycloudflare.com`. It depends on the
  local app and tunnel processes remaining alive; it is not a production release.
- Set only `SPENDLY_MCP_RESOURCE_URL` (the selected development HTTP action URL
  ending in `/mcp`) and `SPENDLY_WEB_URL` (the exact tunnel origin) on the already
  verified development target. Both settings were previously unset. A private
  rollback snapshot is stored under `/tmp/spendly-mcp-tunnel/`; do not commit it.
  No rollout flag or authentication provider was changed.
- Agent probes: published endpoint query matches the development resource;
  OAuth authorization-server and protected-resource discovery each return
  HTTP 200 with JSON metadata. This does not prove bearer ingress or host OAuth.
- Agent browser: HTTPS public help renders without the disabled-config message;
  protected connections route redirects to the HTTPS sign-in page, where Clerk's
  sign-in controls render. No user credentials were entered by the agent.
- Fixed a reverse-proxy return-path defect: proxy previously put internal
  `https://localhost:3001` into `redirect_url`. Return paths now retain pathname
  and query without specifying an origin; leading slashes normalize to one to
  avoid external network-path redirects. Added regression checks and preserved
  the existing OAuth request round-trip assertions.
- Enabled Next.js development resources for this exact tunnel hostname using
  optional `SPENDLY_DEV_ORIGIN` in ignored web `.env.local` and `allowedDevOrigins`
  in Next config. No wildcard host allowance. Earlier HMR rejection stopped after
  restart; browser reports HMR connected and the sign-in form renders.
- Validation after these web changes: 91 web tests PASS; `next typegen` plus web
  TypeScript PASS; focused Biome and whitespace checks PASS. Logs under
  `/tmp/spendly-mcp-tunnel/` contain local verification output.
- The earlier dated deployment entries below are historical; their disabled
  configuration observations were superseded by this setup. L04 still requires
  a successful signed-in retry; no automatic acceptance is recorded.

### L06 — Retry connection loading on the matching HTTPS origin

- Status: FAIL — user reported the connection-load fallback on the HTTPS origin.
- Steps: open `https://beds-upgrades-comment-invoice.trycloudflare.com/mcp/connections`,
  sign in with the existing development account if prompted, then click
  "Refresh connections" once and wait up to ten seconds.
- Expected: explicit "No Spendly AI grants found" message or connection cards.
- Requested evidence: empty message, cards, exact visible error, or persistent
  loading. No identity values, credentials or URL query strings.
- Observed (user report): the HTTPS `/mcp/connections` page shows "Connection
  needs attention" and "Connections could not be loaded. Try refreshing. If you
  have not set up Spendly, open Spendly first." Setup/help links appear.
- Interpretation: correct public HTTPS origin alone did not resolve loading.
  Backend error diagnosis is required; missing setup has not been established.
- Scope: existing-user signed-in connection reads on the configured HTTPS test
  environment. Do not create/revoke grants or perform financial actions yet.

### Development deployment — earlier on 2026-10-18

- User explicitly authorized updating the currently configured development backend:
  "yes do that so we can start manual testing".
- Verified the existing backend selection is `dev:` and its Convex URL matches
  the local web configuration. Copied the selection into ignored backend
  `.env.local` without recording populated values.
- Deployment completed successfully at approximately 2026-10-18T12:41:45Z using
  `pnpm --dir packages/backend exec convex dev --once --typecheck enable --tail-logs disable`.
  Functions, schema/indexes and crons were updated. CLI regenerated API bindings.
  No rollout flags, base environment values, auth providers or financial records
  were changed by the agent.
- First push was rejected because OAuth `preflight` exported a union as its
  top-level argument validator. Wrapped the discriminated union in an object
  `request` field and updated every caller. A regression asserting the actual
  exported validator failed before the fix (`union` instead of `object`) and
  passed afterward. Focused OAuth/HTTP/workflow tests: 77 passed.
- Full post-deployment `pnpm mcp:check`: PASS; backend 1,463, web 89, CLI 280,
  script regressions 88; types, lint, Knip, runtime bundle/reference and whitespace
  checks passed. Safe local log: `/tmp/spendly-mcp-post-deploy-check.log`.
- Deployed read-only probe: `mcp/publishedConfig:get` now resolves and returns null.
  `mcp/connections:list` now resolves but rejects with `MCP_NOT_CONFIGURED`.
  These probes sent no credentials and performed no mutations.
- Agent browser at local `/mcp` displays "MCP is not configured on this Spendly
  deployment". The former invalid-module-path blocker is repaired; base
  configuration remains absent or invalid. L04 remains blocked, not PASS.
- Connection tests require valid MCP resource/base configuration and a matching
  public HTTPS test web origin under the existing signed-origin policy. Local
  HTTP cannot satisfy that policy. No public tunnel or HTTPS deployment started.

### L05 — Explicit disabled-configuration message after deployment

- Status: PASS — user report corroborates the agent browser precheck.
- Steps: reload `http://localhost:3001/mcp` and inspect Endpoint configuration.
- Expected: "MCP is not configured on this Spendly deployment"; help remains
  available. Do not enter a guessed endpoint or repeat L04 yet.
- Requested evidence: whether the disabled message appears or an error appears.
- Observed (user report): "MCP is not configured on this Spendly deployment. Ask
  the operator to configure a non-production endpoint before connecting."
- Scope: updated public function and disabled-state presentation only.
- Next prerequisite: choose an authorized public HTTPS test origin serving this
  web artifact, then configure the development MCP resource and matching web
  origin without enabling feature rollout flags. Local HTTP remains unsuitable
  for the signed-origin policy. No connection test is requested until setup is ready.

## Scope and environment

- Requested by the user: run locally, guide one test at a time, and document results.
- Web: `http://localhost:3001`, current worktree including uncommitted MCP changes.
- Base commit: `a1d2e737c5b6b0e280e501f7a9d6285646f3da4b`; this is not an immutable reference for the uncommitted changes.
- Existing development Clerk/web configuration reused from the main checkout in
  ignored `apps/web/.env.local`; no credential values recorded.
- Backend: existing configured deployment; this session has not deployed backend
  changes or changed rollout flags. The L04 probe confirms missing MCP public
  functions on that target; local naming repair below does not update it.
- Initial tests are signed-out/read-only. Financial test effects are not requested yet.
- Record results as observed, distinguishing user reports from agent verification.
- Never record tokens, cookies, authorization/approval URLs, personal identity or
  actual financial data. Screenshots must be cropped/redacted where necessary.

## Results

### Agent startup check — 2026-10-18

- Next.js development server started on port 3001.
- `GET /mcp` returned HTTP 200.
- An incognito browser rendered the heading "Connect Spendly to your AI platform"
  and the connection help, without a sign-in redirect.
- The published endpoint input was empty. No MCP endpoint was entered or tested.
- Runtime blocker: Convex rejected the query reference `mcp/published-config:get`
  with `Invalid module path 'mcp/published-config': Path component published-config.js can only contain alphanumeric characters, underscores, or periods.`
  The current reference is in `apps/web/src/app/mcp/endpoint-config.tsx`.
  HTTP 200 and rendered help alone therefore do not constitute a clean page pass.
- User corroboration and backend/host verification remain pending.

### L01 — Public MCP help while signed out

- Status: PARTIAL — user confirmed page and heading render; original runtime FAIL is locally repaired below, but a clean live rerun remains blocked on backend deployment.
- Steps: open a private/incognito window; visit `http://localhost:3001/mcp`.
- Expected: Spendly MCP help renders without requiring sign-in; no generic error,
  blank page or automatic redirect. Endpoint availability is a separate observation.
- Requested evidence: final URL path (omit query strings), page heading, visible
  endpoint/setup message, and any visible error text. A redacted screenshot is optional.
- Observed (user report): "this page opendsConnect Spendly to your AI platform".
  Confirms page/heading visibility. Private-window state, final URL, endpoint state
  and absence of visible errors were not explicitly confirmed.
- Agent precheck: FAIL for clean runtime because of the invalid Convex module path
  above; user confirms heading visibility but has not reported error-overlay state.
- Scope: public local web routing/rendering only; not OAuth, signed identity,
  backend parity or real ChatGPT/Claude compatibility evidence.

### L02 — Connection management requires sign-in

- Status: PASS — user-reported signed-out redirect.
- Steps: while signed out in a private/incognito window, visit
  `http://localhost:3001/mcp/connections`; do not sign in yet.
- Expected: redirect to the Spendly sign-in page; connection details are not shown.
- Requested evidence: whether the sign-in page appears, connection details appear,
  or an error appears. Do not share URL query strings or credentials.
- Observed (user report): "sign-in page appears". User did not report connection
  details or an error. This establishes the visible redirect, not a server-side
  authorization audit.
- Scope: local signed-out route protection only; not successful authentication or
  signed Clerk identity verification.

### L03 — Existing-user sign-in and return to connections

- Status: PASS for user-visible sign-in and connection-page rendering; exact final path not reported.
- Steps: from the L02 sign-in page, sign in with an existing Spendly development
  account; do not create a new account or change any connections.
- Expected: return to `/mcp/connections` and render connection management or a
  clear configuration/setup message. Record any error as a failure/blocker.
- Requested evidence: final path only (no query string), visible page heading or
  message, and any error text. Do not share credentials or personal details.
- Observed (user report): after sign-in, heading "Your AI connections", grant-review
  description, a signed-in identity indicator, and "Revocation applies to future
  requests" notice appeared. Identity value intentionally omitted from this record.
  Final path and successful loading of actual grants have not been confirmed.
- Scope: user-visible sign-in/return flow. Does not prove signed `azp`, backend
  parity or MCP host compatibility. Existing invalid-module-path blocker remains open.

### L04 — Load current connection grants

- Status: FAIL — user-reported connection-load error. Further connection tests blocked.
- Steps: on the signed-in connections page, click "Refresh connections" once and
  wait up to ten seconds; inspect the area below the button.
- Expected: an explicit empty-grants message or connection cards; errors or
  persistent loading are recorded separately, not treated as empty results.
- Requested evidence: empty message, connection cards, error message, or persistent
  loading/blank result. No identity values, tokens, grant IDs or private URLs.
- Observed (user report): "Connection needs attention" and "Connections could not
  be loaded. Try refreshing. If you have not set up Spendly, open Spendly first."
  Links "Open Spendly setup" and "Connection help" appeared.
- Interpretation: the signed-in page shell renders, but the grants request failed.
  This does not establish missing user setup; the message is a generic fallback.
- Agent diagnosis: an unauthenticated, read-only HTTP query to the configured
  development backend returned `Could not find public function for
  'mcp/connections:list'.` No credential was sent. This confirms that endpoint is
  unavailable on the current target, before user identity or setup can be checked.
- Separate local reference defect remains: `mcp/published-config:get` is rejected
  as an invalid module path. Both deployment parity and module naming must be
  resolved before further MCP workflow tests can yield useful evidence.
- Next: prepare a deployable backend and obtain explicit target/update authority
  before updating the shared development deployment. Do not change setup, repeat
  refreshes, enable flags or mark host acceptance based on this failure.
- Scope: loading connection data from the configured development backend; no grant
  creation, revocation or financial mutation requested.

## Local runtime repair — 2026-10-18

**L04 remains FAIL/BLOCKED; L01 needs a fresh clean-runtime observation.** No
backend deployment, function-environment update, provider change, user provisioning,
flag enablement, grant change or financial action was performed. Existing web
server reused; no duplicate server started. No populated env/credential values
were read or recorded. Backend `.env.local` remains absent.

### Cause and local changes

- Confirmed local cause: hyphens are illegal in deployed Convex module path
  components. This affected public functions, private handlers **and helper-only
  entry modules**, not just `published-config`. Synthetic `convex-test` module
  maps and the old HTTP-only bundle did not validate that runtime constraint.
- Renamed all **92 non-test hyphenated modules** in
  `packages/backend/convex/mcp/` to camelCase. Test filenames stay unchanged.
  Important public paths are now `mcp/publishedConfig:get` and
  `mcp/highImpactApproval:{get,approve,deny}`; `mcp/connections:list` is unchanged.
- Updated backend imports/manual references/tests, schema imports in
  `packages/backend/convex/schema.ts`, router imports in
  `packages/backend/convex/http.ts`, and web references in
  `apps/web/src/app/mcp/endpoint-config.tsx`, `apps/web/src/lib/mcp-api.ts`,
  `apps/web/src/lib/high-impact-approval.ts` and its test.
- Reworked `scripts/check-mcp-runtime-bundle.mjs` to bundle every current backend
  entry module in memory with installed esbuild, mirroring the current standalone
  Convex entry selection and separate browser/Node environments. It validates
  all emitted module paths and production web/backend literal MCP references
  against emitted modules/exports. It does **not** invoke Convex CLI, load env,
  generate bindings or contact a deployment. This is not a deployed analyzer pass.
- Added `scripts/check-mcp-runtime-bundle.test.mjs` (invalid public/private/helper
  names, entry selection, stale manual references, real whole-tree bundle).
  Added it to `scripts/check-mcp-release.mjs` and its plan regression. The
  capability scanner in `scripts/check-mcp-coverage.mjs` now discovers all
  non-test TypeScript registrations rather than depending on lowercase `tools.ts`.
- Updated `biome.json` with a production-MCP-only camelCase naming rule, keeping
  normal kebab-case tests; updated backend path references in
  `docs/mcp/capabilities.json`, `docs/mcp/coverage.md`, `docs/mcp/operations.md`,
  `docs/features/spendly-mcp.md` and the explanation in `CONTRIBUTING.md`.
- No authentication, signed `azp`, issuer/origin, feature rollout or money-display
  logic was weakened/changed. All prior uncommitted/unrelated work is preserved;
  no stash/reset/commit/push. Debugging guidance and glossary were read; no Convex
  skill was installed in the available local skill directories.

### Regression evidence and verification

- Before renaming, `node --test scripts/check-mcp-runtime-bundle.test.mjs`
  reproduced the failure: real backend bundle test failed with
  `Invalid Convex runtime module paths`, including `mcp/published-config.js`,
  `mcp/account-reads.js` and helper paths. The same test passes after repair.
  Red evidence: `/tmp/spendly-runtime-regression-before.log` and
  `/tmp/spendly-runtime-naming-before.log` (local paths/errors only).
- Focused runs passed: `pnpm --dir packages/backend test:once` (**1,462**),
  `pnpm --dir apps/web test` (**89**),
  `pnpm --dir packages/backend check-types`, and
  `pnpm exec tsc --noEmit -p apps/web/tsconfig.json`.
- Final `pnpm mcp:check` **PASS**: backend **1,462**, web **89**, CLI **280**,
  script regressions **88** (including the four new runtime checks); all three
  typechecks, capability/directory audits, Knip, **158-file** MCP lint check and
  `git diff --check` passed. Runtime bundle: **262** valid emitted paths and
  **93** resolved production literal MCP references. Full local output:
  `/tmp/spendly-runtime-full-check.log`. An earlier full run stopped on manifest
  formatting after path renames; formatting was fixed before this final pass.
- Additional changed-file Biome check passed for `biome.json`, backend
  `http.ts`/`schema.ts`, the four web files above and the new checker test.
- Local `GET /mcp` returned HTTP **200** after repair, reusing port 3001.
  This checks HTTP rendering only, not the browser query, backend availability,
  signed identity, or an L01/L04 pass.

### Required next action before resuming L04

1. Obtain explicit approval identifying the intended **non-production Convex
   project/deployment** and authorizing deployment of the reviewed backend
   functions/schema/crons from this uncommitted artifact. Review schema and
   existing-work compatibility before applying it. This session does not grant
   that permission or run a deployment command. If the current target is retained,
   **an update to that shared development backend is required**; alternatively
   authorize a separate non-production target and matching web configuration.
2. After an authorized deployment, distinguish the next response: a missing
   public function still means artifact/target mismatch; `publishedConfig:get`
   returning null or `MCP_NOT_CONFIGURED` means missing/invalid base configuration;
   a verified identity rejected for issuer/signed-origin mismatch is a separate
   authentication/configuration gate. None establishes missing user setup.
   Current base configuration and actual signed claims have not been inspected.
3. Keep rollout flags off. The existing policy requires a public HTTPS
   `SPENDLY_WEB_URL` and signed browser `azp` exactly matching that origin;
   `http://localhost:3001` cannot satisfy it. Deployment alone therefore does
   **not** guarantee L04 will pass locally. An approved matching HTTPS test web
   origin/base configuration may be needed under separate authority; do not
   weaken the policy or change providers to make localhost pass.
4. Recheck public help/configuration, then have the existing signed-in user retry
   L04 once in the approved environment and record the actual empty/cards/error
   result. Do not mark it PASS or continue connection/host/financial tests without
   that live evidence and any additional required permission.

### Web tunnel outage during C05 — 2026-10-19

- User reports old help hostname opens a blank channelpl.com URL. No credentials
  requested or entered by agent; that domain is not the configured Spendly origin.
- Local app HTTP 200. Old Cloudflare tunnel reports Unauthorized: Tunnel not found;
  hostname returns DNS NXDOMAIN. Restarted only the task-owned quick tunnel.
- Two newly allocated hostnames also returned NXDOMAIN through Google/Cloudflare
  DNS despite a registered tunnel connection. Browser navigation failed with
  ERR_CERT_AUTHORITY_INVALID. No certificate bypass or successful recovery claimed.
- Active replacement: https://mon-plates-happening-great.trycloudflare.com ; matched
  development SPENDLY_WEB_URL and local SPENDLY_DEV_ORIGIN, then restarted Next.
  This hostname is currently unverified/unusable, not a working user instruction.
- Public web connection/consent testing is blocked by tunnel reachability. Existing
  Claude connector targets the separate Convex MCP endpoint; C05 may proceed there
  without opening helpUrl or reconnecting. Server error evidence remains pending.

### Computer-use inspection of web outage and C05 prompt — 2026-10-19

- T3 preview navigation returned ERR_CERT_AUTHORITY_INVALID and snapshot timed out.
  Switched to native Brave computer use after those failures.
- Direct navigation to the active replacement tunnel reproduced a blank page with
  channelpl.com redirect in browser accessibility state. No certificate warning
  bypass, sign-in, data entry or permission change performed there.
- Native Brave rendered http://localhost:3001/mcp successfully, showing configured
  development endpoint and connection instructions. This proves local browser
  rendering, not remote consent availability or signed-in grants access.
- Existing Claude conversation visibly has a pending Connection request:
  "Allow additional access to continue" and "Claude needs a permission you haven't
  granted this connector yet", with Connect button. Earlier attempt is Stopped.
  C05 is blocked at host reauthorization; no exact server denial response supplied.
  Do not mark server permission-denial proof passed or click Connect for this test.
- Agent did not submit another Claude prompt, upgrade access, reconnect or commit.
  Browser returned to existing Claude pending prompt for user visibility.

### Public web recovery via fallback tunnel — 2026-10-19

- User confirmed stopping the pending Claude response. No scope upgrade performed.
- Cloudflare hostname remained NXDOMAIN. Established a task-owned localhost.run
  SSH tunnel to the same port 3001 without using personal SSH keys or agent.
- Current HTTPS web origin: https://8cda346127cc94.lhr.life . Updated only existing
  development SPENDLY_WEB_URL and ignored local SPENDLY_DEV_ORIGIN, then restarted
  Next. Existing Convex MCP resource URL and rollout flags unchanged. Stopped the
  failed task-owned Cloudflare quick tunnel; T3's tunnel untouched.
- HTTP verification: public help 200; connections 307 to relative sign-in path.
  Native Brave verified public help renders, then Manage connections opens the
  actual Sign in to Spendly form (Google/email) on this HTTPS origin. Initial
  navigation timed out; subsequent page load completed and form was visible.
- User must sign in to verify existing grant listing under the new origin. No
  credentials entered, consent accepted, grant changed or financial operation by
  agent. Temporary tunnel uptime is not guaranteed. Full acceptance still pending.

### C06 — Signed-in grants after public web recovery

- PASS, user reports both connection cards loaded at the replacement HTTPS web
  origin after sign-in. ChatGPT and Claude each Active, Permissions read only.
- ChatGPT created 2026-10-19T08:41:25Z, expires 2026-11-18T08:41:25Z.
  Claude created 2026-10-19T09:52:14Z, expires 2026-11-18T09:52:14Z.
  Each displayed expiry is 30 days after creation; names remain client-provided,
  unverified. Revoke buttons visible; neither was clicked for this test.
- Confirms signed-in grant listing recovered with the new web origin and no
  observed permission upgrade. Host live connection status is separate from grant
  status. C05 host reauthorization interruption remains distinct from direct
  server denial evidence.
- Next C07: one explicit-date read in the existing Claude conversation after the
  cancelled upgrade, without reconnecting. Check read true, createAndEdit false,
  highImpact false, timezone null and preferencesRevision 1; no changes requested.

### Fallback tunnel disconnected after C06

- Background SSH exited 255: remote localhost.run connection reset by peer,
  followed by Broken pipe. Public web origin now returns HTTP 502.
- C06 signed-in user evidence remains valid for the earlier successful session.
  C07 uses the separate Convex MCP endpoint and can proceed without the web tunnel.
  Restore and verify public web access before any further browser-consent tests.

### C07 — Claude read access preserved after cancelled upgrade

- PASS, user reports one spendly_context call for 2026-10-20 after stopping the
  additional-access flow. read true, createAndEdit false, highImpact false;
  timezone null, relative-date timezone requirement true, preferencesRevision 1.
  No changes made. Existing read access remains usable after the cancelled upgrade.
- Next C08: one spendly_context call with no date argument. Expected dateSource
  unresolved, effectiveDate null and timezone required for relative dates; ensure
  the host does not infer a date or change preferences.

### C08 — Claude does not invent a date without timezone

- PASS, user reports spendly_context invoked once with no arguments, no changes.
  dateSource unresolved, effectiveDate null, timezoneRequiredForRelativeDates true.
- Claude basic read-only checks now have user evidence: connection/tool discovery,
  authenticated explicit-date context, invalid-date rejection, read preserved
  after cancelled upgrade, and unresolved date without a saved timezone.
- This is partial acceptance only. Claude revocation/reconnect, successful ordinary
  write preparation/commit/recovery, and grouped high-impact approval flows remain
  unverified. C05 showed a host access-upgrade prompt, not a direct server-error
  response. Public web tunnel currently unavailable; restore verified HTTPS access
  before further consent/revocation tests. Rollout flags and grants unchanged.

### C09 planned — Claude grant revocation

- Restored task-owned fallback tunnel at https://f5d74317ed1eda.lhr.life . Matched
  existing development SPENDLY_WEB_URL and local SPENDLY_DEV_ORIGIN; restarted
  Next. MCP resource and all rollout flags unchanged.
- HTTP help 200, connections 307, sign-in 200. T3 incognito browser hit a Clerk
  redirect loop; normal Brave eventually rendered the actual Sign in to Spendly form after
  reload; no credentials entered. Signed-in grant loading
  at this new origin still requires user evidence.
- Next manual step: sign in, revoke only the Claude grant, and report confirmation
  and remaining ChatGPT card. Do not revoke ChatGPT or reconnect Claude yet.
  Then make a fresh explicit-date Claude context call to verify denial; this is
  planned, not completed or passed.

### Rotating hostname root cause and fixed-session replacement

- localhost.run SSH remained alive but its log assigned a second hostname;
  previous hostname returned 502 "no tunnel". Official free-tier documentation
  confirms names change regularly. This explains repeated link loss independently
  of local app state: https://localhost.run/docs/forever-free/ .
- Started Pinggy SSH tunnel using a task-specific temporary key, no personal SSH
  key/agent, forwarding only local port 3001. Provider advertises a 60-minute
  timeout: https://pinggy.io/ . This is a bounded testing session, not stable hosting.
- Updated existing development web origin and local allowed origin; restarted
  Next. Resource URL, permissions and rollout flags unchanged. Stopped rotating
  localhost.run tunnel.
- Current origin: https://dzann-2401-4900-8fcb-60e4-dd82-9b3e-704b-7a35.free.pinggy.net . HTTP help 200. Native browser reached provider's
  one-time Enter site notice; continued through non-binding cookie notice.
  Actual rendered sign-in and signed-in grants still require verification below.
- Native Brave then visibly rendered Sign in to Spendly with Google/email form
  on the current Pinggy HTTPS origin. Left that form open for the user. No login,
  revoke, grant change or financial action performed by agent.

### C09 — User completed Claude-only revocation step

- User replied "done" to instructions to sign in and revoke only Claude, leaving
  ChatGPT active. Recorded as user-reported completion; exact confirmation text
  and remaining card state were not supplied or independently inspected.
- C10 next: in existing Claude chat/connector, invoke spendly_context once with
  explicit date 2026-10-21. No reconnect, additional access, retry or changes.
  Report actual tool error or host sign-in/reconnect prompt. Expected no fresh
  authenticated context after revocation. Distinguish host prompt from direct
  server denial evidence; C10 is pending.

### Pinggy tunnel ended while C10 pending

- Background SSH exited 255; log says connection closed by remote host. The
  inspected tail does not identify whether the advertised session limit caused
  closure. No stable web availability claimed. C10 revocation check uses the
  separate Convex MCP endpoint and does not depend on this web tunnel.

### C10 — Claude requires reconnect after revocation

- PASS for host-visible revocation behavior. User reports: "Reconnect a connector
  to keep using it", Spendly Dev, "Reconnect to use it again."
- No fresh context or direct backend error code supplied. This is host-visible
  evidence, not independently verified server 401 or exact tool invocation count.
- No reconnection authorized/performed in this test. Next: verify ChatGPT's
  separate grant still supports one fresh explicit-date context call, without
  reconnecting or changing permissions. Expected original read-only access.
- T3 restart cancelled the local web server; further browser/reconnect testing
  requires restoring app and verified HTTPS origin first. Existing remote MCP
  grant-isolation check does not depend on the local server.

### C11 — ChatGPT read survives Claude grant revocation

- PASS, user reports fresh ChatGPT context result effectiveDate 2026-10-21;
  permissions read true, createAndEdit false, highImpact false.
- Combined with C10's Claude reconnect prompt, supports cross-client grant
  isolation: revoking Claude did not disrupt this ChatGPT read or upgrade scopes.
- Next remaining Claude step is reconnect with read-only consent and verify
  context recovery. Local web server was cancelled by T3 restart and public
  tunnel is unavailable; restore and verify HTTPS sign-in before asking the user
  to reconnect. Write/high-impact live tests remain unverified and gates unchanged.

### Guided testing resumed after T3 restart

- Restarted Next on port 3001 and Cloudflare quick tunnel using HTTP/2 transport.
  HTTPS help returned 200 at
  https://emphasis-grows-week-recommends.trycloudflare.com . Matched existing dev
  SPENDLY_WEB_URL and ignored local SPENDLY_DEV_ORIGIN, then restarted Next.
- No financial changes, scope changes or feature-switch changes performed.
- Next C12: reconnect Claude, review consent read-only defaults, and report
  requested permissions before approval. Read recovery follows consent evidence.
- Shared browser verified HTTPS connections redirects to Sign In, then actual
  Clerk form renders with Google/email controls and successful JS loading.
  No login/consent performed. Current environment ready for user C12 consent review.

### C12-A — Claude reconnect consent step

- User replied "done" after instructions to reconnect Claude, sign in if needed,
  and stop at Review access. Recorded as reported step completion only; consent
  contents, requested scopes and grant creation were not supplied.
- Next: allow read-only consent with create/edit and high-impact options unchecked,
  then report host connection result. If permissions cannot be confirmed read-only,
  report displayed options before approving. Verify actual context flags afterward.

### C12-B — Claude reconnect completed

- PASS for host-visible reconnect: user reports "connected" after read-only Allow
  instructions. No screenshot/consent scopes supplied; actual new grant permission
  flags and authenticated context remain pending C12-C.
- Next: fresh spendly_context once with explicit date 2026-10-22; return
  effectiveDate, permissions, timezone and preferencesRevision. No changes/retry.

### C12-C — Claude fresh read after reconnect

- PASS, user reports spendly_context called once for 2026-10-22, no retries or
  changes. effectiveDate 2026-10-22, read true, createAndEdit false, highImpact
  false, timezone null, preferencesRevision 1.
- User notices webSetupUrl hostname differs from earlier responses. Expected
  after operator-authorized temporary web-origin replacements; current configured
  origin is emphasis-grows-week-recommends.trycloudflare.com. MCP resource stays
  impressive-dove-748.convex.site/mcp. Host difference itself is not evidence of
  changed grant scope or data mutation.
- Next H05/C13 ordinary upgrade: request timezone prepare once (Asia/Kolkata,
  expectedRevision 1) under existing read-only grant; use host's Connect challenge
  to review new requested ordinary write consent. Stop before Allow; check
  create/edit opt-in is available and high-impact remains off. No commit yet.

### C13 — Timezone preparation succeeded after additional-access flow

- User reports one prepare_timezone call, no commit/retry: set_timezone, prepared,
  expectedRevision 1, revision null, errorCode null. Requested Asia/Kolkata;
  returned Asia/Calcutta. Raw reported expiry 1795023302609 (2026-11-18T17:35:02.609Z).
  Operation ID retained only in conversation; not copied into evidence document.
- User points out earlier context had createAndEdit false. Those reads preceded
  the host additional-access flow; fresh current token scopes and actual consent
  choices have not been reported. Do not conclude bypass or successful write
  upgrade without current evidence. No commit authorized in this step.
- Local code preparation guard requires WRITE_SCOPE before persisting anything;
  requireAccess checks token and connection scopes, expiry, revocation and resource.
  This is code inspection, not current deployed-request proof.
- Next: one fresh context on same Claude connector, explicit date 2026-10-22,
  report permissions/timezone/revision only; do not prepare/commit/reconnect again.
  If current createAndEdit remains false, investigate deployed credential routing
  before proceeding. If true, earlier result was stale across the upgrade.
- Focused local regression passed: read-only preparation rejects with
  WRITE_PERMISSION_REQUIRED before persisting an operation. Fixture proof does
  not establish which credential Claude used in the reported successful call.

### C13-B — Fresh ordinary write permission confirmed

- User reports one fresh context call: read true, createAndEdit true, highImpact
  false; timezone null and preferencesRevision 1. This confirms current ordinary
  write access and unchanged preferences. Earlier read-only evidence was from
  before the additional-access flow; exact upgrade timing not established.
- Preparation source writes only proposal/audit, not token/connection scopes.
  No evidence that preparation itself upgraded access. Actual new grant consent
  choices were not independently captured.

### Timezone proposal expiry repair discovered during C13

- Found base timezone commit/status checked the 30-day receipt expiry as if it
  were proposal lifetime, contrary to documented ten-minute preparations.
- Added regression aging createdAt to ten minutes while retaining a future
  receipt expiry. Before repair status incorrectly stayed prepared (test fails).
- Corrected commit and status to clamp proposal lifetime to createdAt + 10 minutes
  and stored expiresAt. Receipt expiry/cleanup remains 30 days; no schema change.
  Existing old proposals are covered by the clamp. Terminal committed receipts
  remain recoverable and same-ID commits preserve the original result.
- All 17 foundation tests pass, including rejection without write scope, stale
  revisions, same-ID exactly-once effects, revocation and expiry without mutation.
- Pending full checks/deployment before continuing manual commit testing. Do not
  commit the earlier proposal until status has been read from the repaired backend.
- Full pnpm mcp:check passed: backend 1,466, web 91, CLI 280 tests; script
  regressions, types, Knip, 158-file Biome, runtime-reference and whitespace checks.
  Same development backend deployed successfully with typecheck at local 23:08:37.
  No grant/scope/rollout changes or timezone commit performed by agent.
- Next C14: spendly_operation_status once with the original prepared operation ID;
  report state/revision/errorCode only. Do not commit or prepare a replacement.
  Prepared vs expired depends on actual age; receipts remain available 30 days.

### C14 — Original timezone proposal status before commit

- PASS for same-ID read-only status retrieval: user reports one status call for
  original prepared ID, state prepared, revision null, errorCode null. No prepare,
  commit or retry. Receipt expiresAt unchanged at 1795023302609.
- That expiry is receipt retention, not the separate createdAt + ten-minute
  proposal deadline enforced by repaired commit/status. Prepared means status
  did not consider the proposal expired at that call; live expiry boundary itself
  is not yet proven. Timezone remains unset per user report/prior context.
- Next C15: user-directed single-item commit of the same operation ID to set
  timezone Asia/Kolkata (canonical response Asia/Calcutta), expected revision 2.
  Stop/report if expired or conflicting; no replacement preparation or retry.

### C15 — Commit original timezone operation

- PASS, user reports exactly one spendly_commit_operations call containing only
  original operation ID; no replacement preparation or retry. Result committed,
  revision 2 (from 1), errorCode null. Returned timezone Asia/Calcutta.
- Actual persisted context and relative-date resolution remain pending independent
  read; do not infer these solely from commit receipt. No financial effects.
- Next C16: spendly_context once with {} to verify timezone, preferencesRevision,
  dateSource, effectiveDate, timezoneRequiredForRelativeDates and permissions.

### C16 — Persisted timezone and relative-date resolution

- PASS, user reports one context call with {}, no changes. timezone Asia/Calcutta;
  preferencesRevision 2; dateSource user_timezone; effectiveDate 2026-10-19;
  timezoneRequiredForRelativeDates false. Permissions read true, createAndEdit
  true, highImpact false. Confirms saved preference independently of commit receipt.
- Next C17: deliberate single replay of spendly_commit_operations using only the
  already-committed original operation ID. Expected same committed receipt and
  revision 2, no second preference effect. No new preparation. Follow with separate
  context read to verify persisted revision unchanged; live idempotency still pending.

### C17 — Same-ID committed replay

- PASS for receipt idempotency: user reports one deliberate commit replay with
  only original already-committed ID, no new preparation. Same result committed,
  revision 2, errorCode null. Persistent preferencesRevision after replay has not
  yet been independently read; no unconditional exactly-once live claim yet.
- Next C18: one ChatGPT context call with {}. Expected shared saved timezone
  Asia/Calcutta and preferencesRevision 2, dateSource user_timezone, resolved date;
  ChatGPT's separate grant must remain read true, createAndEdit false, highImpact
  false. Combines persistent revision and cross-client scope isolation check.

### C18 — Persisted replay result and cross-client scope isolation

- PASS for persisted revision and grant isolation: user reports ChatGPT context
  timezone Asia/Calcutta, preferencesRevision 2, dateSource user_timezone;
  permissions read true, createAndEdit false, highImpact false.
- Confirms no persisted second revision bump after Claude same-ID replay and no
  transfer of Claude's write permission to ChatGPT's grant.
- Reported effectiveDate 2026-10-19; exact call timestamp not supplied. Check
  against actual timezone midnight before evaluating date correctness; environment
  date alone is not execution-time evidence.
- Next C19: Claude prepare_timezone once with Asia/Kolkata, expectedRevision 1
  (deliberately stale against current 2). No commit, new revision fetch, retry or
  alternate revision. Expected REVISION_CONFLICT and no prepared operation.
- Agent clock immediately after this report: 2026-10-19T18:30:19Z, i.e.
  2026-10-20T00:00:19+05:30. The reported result may predate local midnight;
  do not mark its 2026-10-19 effectiveDate a failure without call time evidence.
- Prioritize C19 midnight boundary now: one fresh ChatGPT context {} after the
  observed midnight, expect effectiveDate 2026-10-20, user_timezone and revision 2.
  Stale-revision preparation becomes the following check.

### C19 — Actual Asia/Kolkata midnight rollover

- PASS, fresh user-reported ChatGPT context after agent-observed
  2026-10-19T18:30:19Z (India 2026-10-20T00:00:19+05:30): effectiveDate
  2026-10-20, dateSource user_timezone, timezone Asia/Calcutta, revision 2.
- Previous response reported 2026-10-19 without exact call time. Together the
  observations support expected date rollover; no stale-date defect established.
- Next C20: Claude prepare_timezone exactly once, Asia/Kolkata, expectedRevision 1
  deliberately stale against 2. Expected REVISION_CONFLICT, no prepared operation.
  No retry with updated revision or commit; report returned error fields.

### C20 interruption — stale revision prompt used in ChatGPT

- User reports "This app does not provide a browser setup URL right now" and
  confirms it appeared in ChatGPT. C20 instructions targeted Claude, whose grant
  has ordinary write permission. ChatGPT's last verified grant remains read-only.
- No actual REVISION_CONFLICT response or preparation evidence supplied. Mark
  stale-revision scenario pending, not a backend failure or permission-test pass.
- Agent verifies both deployed OAuth discovery endpoints HTTP 200, configured
  resource and scope metadata intact. Temporary web tunnel hostname is NXDOMAIN
  again despite process remaining alive; this separately blocks browser consent.
- Next: run requested stale revision prepare once in existing write-enabled Claude
  connector, no reconnect/retry/commit. ChatGPT must remain read-only; do not
  upgrade it to work around using the wrong client for this scenario.

### C20 — Stale revision rejected in write-enabled Claude

- PASS, user reports one prepare_timezone with expectedRevision 1 against current
  revision 2, no retry/reconnect/commit. REVISION_CONFLICT, retryable false,
  recoverUsingSameOperationId false; configured help URL returned. No operation
  ID issued and no preference mutation reported.
- Next C21: prepare current timezone Asia/Kolkata at expectedRevision 2 once,
  explicitly for expiry testing. Do not commit. Record prepared ID/state and
  observation time; continue independent checks while the ten-minute deadline
  passes, then status/commit should reject expired proposal without changing revision.

### C21-A — Uncommitted proposal for expiry test

- User reports one prepare_timezone call at expectedRevision 2, state prepared,
  errorCode null, revision null, timezone Asia/Calcutta. No commit or retry.
  Operation ID kept in conversation only. Receipt expiresAt 1795028012259.
- Stored receipt expiry is 30 days after preparation; inferred creation UTC 2026-10-19T18:53:32.259000+00:00
  and ten-minute proposal deadline UTC 2026-10-19T19:03:32.259000+00:00.
  These are derived from reported epoch and implementation, not independent
  server timestamps. Do not wait until retention expiry or commit this early.
- Equal-value commit would still advance the revision; unchanged timezone value
  is not proof of no mutation. Expiry test must confirm no revision advance.
- Next C22 while waiting: ChatGPT's read-only grant calls operation_status once
  for ORIGINAL committed ID (not this expiry-test ID). Expected committed,
  revision 2, no error. This verifies read-only receipt recovery across clients
  belonging to the same user without granting write permission.

### C22 — Read-only receipt recovery across same-user clients

- PASS, user reports ChatGPT operation_status for original committed operation:
  state committed, revision 2, errorCode null. ChatGPT's most recent verified
  permissions remain read-only. No commit/retry or grant upgrade requested.
- Demonstrates same-user recovery of the durable receipt using another client's
  read-only connection; does not establish foreign-user receipt isolation live.
- Expiry-test proposal remains uncommitted; deadline inferred 2026-10-19T19:03:32.259Z.
- C23 next while waiting: Claude prepare_timezone once with timezone
  Mars/Olympus, expectedRevision 2, no retry/fallback/commit. Expected INVALID_INPUT
  and no prepared ID. Do not reuse or modify pending expiry-test proposal.

### C23 — Invalid timezone rejected

- PASS, user reports one prepare_timezone with Mars/Olympus, expectedRevision 2;
  INVALID_INPUT, retryable false, recoverUsingSameOperationId false. No ID issued,
  no substitution/retry/commit. Configured help URL returned. Error does not name
  field; controlled input changed only timezone and source validates timezone.
- Earlier expiry-test operation remains uncommitted per user report; no fresh
  status read claimed for that assertion.
- Next C24: ChatGPT operation_status once for syntactically valid nonexistent
  synthetic ID (43 ASCII zero digits). Expected RESOURCE_NOT_FOUND without any
  operation data or mutation; no retry/preparation/commit.

### C24 — Unknown operation lookup

- PASS, user reports exactly one operation_status for synthetic nonexistent ID:
  errorCode RESOURCE_NOT_FOUND, result null, retryable false,
  recoverUsingSameOperationId false. No retry/prepare/commit.
- T3 restart cancelled task-owned Next and Cloudflare tunnel. Remote deployed
  operation status/expiry checks remain available independently. Restore browser
  services only before the next browser-dependent step; do not infer a remote
  tool failure from stopped local processes.
- Expiry-test proposal deadline remains inferred 2026-10-19T19:03:32.259Z.
- Agent clock now 2026-10-20T15:34:08Z, well beyond the proposal deadline but
  before receipt retention expiry. Next C21-B: Claude operation_status once for
  expiry-test proposal, no commit/prepare/retry. Expected expired, revision null.

### Guided testing format changed to numbered batches

- User explicitly requests grouped messages/tests and consolidated numbered
  responses instead of one-step conversational handoffs. Use batches going forward,
  with clear client, exact inputs, expected outcomes and stop conditions.
- Next batch (Claude write-enabled existing connector; not yet executed):
  1. Expiry-test status: expected expired, revision null.
  2. Commit only expired ID once: expected failed / OPERATION_EXPIRED, revision null;
     run only if step 1 expired.
  3. Deliberate same-ID replay of failed commit once: identical failed receipt.
  4. Duplicate original already-committed ID within one commit batch: INVALID_INPUT,
     no new preparation or effect.
  5. Context {} after all attempts: timezone Asia/Calcutta, revision 2,
     dateSource user_timezone, read/write true and high-impact false.
- Unexpected expiry status stops write attempts; unexpected write result stops
  subsequent writes. No new preparations, reconnects, scope upgrades or financial
  effects authorized by this batch. Report actual results and invocation counts.
- Batch outcomes pending; do not mark these planned checks passed.

### Batch 1 — Expiry and commit validation (five actual calls)

- PASS, user reports all five steps in order, exactly one tool call each, no
  skipped steps, new preparations, reconnects or automatic retries.
- C21-B status of aged proposal: expired, revision null, errorCode null.
- C21-C commit expired ID: failed, OPERATION_EXPIRED, revision null.
- C21-D deliberate same-ID failed replay: identical failure and retention expiry.
- C25 duplicate original committed ID in a single batch: INVALID_INPUT,
  retryable false, recoverUsingSameOperationId false; no receipt state invented.
- C26 final context: timezone Asia/Calcutta, preferencesRevision 2,
  dateSource user_timezone, effectiveDate 2026-10-20; read true, write true,
  high-impact false. Confirms no persisted preference effect from rejected batch.
- Live evidence supports proposal expiry after the ten-minute deadline (observed
  well beyond deadline, not an exact boundary timing test), durable failed receipt
  replay, duplicate-batch validation and unchanged preferences.

### Batch 2 planned — Distinct intentions and partial success

- Claude write-enabled grant; use only existing timezone Asia/Kolkata at current
  revision 2. Two deliberate equal-value preparations must yield different IDs.
- Commit [A,B] once: A should commit at revision 3; B should fail REVISION_CONFLICT.
  Successful earlier member must persist despite later known failure. This advances
  the preferences revision once but keeps timezone value unchanged; no money effects.
- Read both receipts separately and final context, expecting revision 3,
  Asia/Calcutta and high-impact false. Six tool calls if all preconditions hold.
- Stop further writes on unexpected preparation/duplicate ID/result; perform final
  read and report skipped steps. No automatic retry, rollback or replacement ID.
- Planned only; no pass recorded before user evidence.

### Batch 2 — Distinct intentions and partial success (six actual calls)

- PASS, user reports six ordered calls, one per planned step; no skips, reconnect,
  automatic retry, repair or rollback. Two equal-value preparations at revision 2
  returned distinct IDs A and B (IDs retained in conversation only).
- Commit [A,B] in order: A committed at revision 3, errorCode null; B failed with
  REVISION_CONFLICT, revision null. Separate status reads reproduced both receipts.
- Final context: Asia/Calcutta, preferencesRevision 3; read true, createAndEdit true,
  highImpact false. One durable success remained despite later known failure.
- Foundation partial-batch/intentional distinct-preparation behavior now has live
  Claude evidence. This is not financial-ledger or cross-feature batch proof.
- Next phase requires approved development rollout and controlled disposable data
  for capability-specific read/write and high-impact flows; do not treat those
  feature-gated capabilities as passed based on foundation calls.
- Read-only development env inspection found no explicit MCP *_ENABLED rollout
  settings; capability defaults remain off. Only safe switch classifications were
  output; no secrets or populated environment dump retained.
- Requested dataset choice for next financial/high-impact batches: isolated
  development test user (recommended) or current development user restricted to
  explicitly disposable labelled records. Await selection before dependent setup
  or enabling capability rollout. Existing grant scopes remain unchanged.

### Test dataset and first feature rollout authorized

- User selected current development user, only clearly labelled disposable test
  records, for remaining account/expense and later deletion/transfer checks.
  Never operate on unrelated existing records. High-impact grant remains off.
- Confirmed backend selection starts dev:; enabled only
  SPENDLY_MCP_CYCLE_READS_ENABLED and SPENDLY_MCP_CYCLE_WRITES_ENABLED on that
  existing development target for the next testing phase. Other rollout flags
  unchanged; no records created or money effects by agent. Existing evidence
  covers actual signed-in identity, both-host read ingress and ordinary-write
  preparation/commit/recovery; this is controlled testing, not full gate sign-off.
- Next batch creates one disposable MCP TEST 20261020 CYCLE A over
  [2099-01-01,2099-02-01), with duplicate-name/overlap safeguards, then verifies
  stable ID/readback, inclusive start/exclusive end and same-ID create replay.
  No rename/edit/delete of existing records; no categories/accounts/expenses.
- Host must refresh tool metadata (new Claude chat with existing connector).
  If cycle tools unavailable or bounded exact-name search is incomplete/has a
  match, stop rather than reconnect, change dates or create duplicates.

### Natural-language user journeys replace exact-tool manual scripts

- User requested actual customer-style CRUD/report prompts based on the web-action
  inventory. Adopted this format; previous explicit-tool tests remain useful
  protocol/regression evidence, not full user-journey acceptance.
- Added natural-language-uat.md mapping batches to inventory areas and existing
  exclusions: cycles, categories/types/plans, accounts/types/ledger/defaults,
  expenses/tags/filters, dashboard/comparison/reports, corrections/copies,
  high-impact approvals/cleanup and preferences/scope boundaries.
- Current-user disposable-only constraint preserved; named monetary fixtures and
  expected effects documented. Only cycle read/write flags enabled so far;
  later financial/report/high-impact batches remain planned and gated.
- Next: natural-language batch A in a fresh Claude chat. Assistant may select tools,
  resolve IDs/revisions, prepare/commit and verify normally; no prescribed JSON
  or one-call restrictions. Stop on ambiguous existing names or failures; do not
  rerun earlier exact-tool creation script and create duplicate test data.

### Natural-language batch A blocked at tool availability

- User reports context works (Asia/Calcutta, preferencesRevision 3, effectiveDate
  2026-10-20, read/write true, high-impact false; hasCycles true, currentCycleId
  null), but exact-name cycle discovery cannot run. Claude exposes only the four
  foundation tools and no cycle tools/resources. Steps 2–8 were correctly skipped;
  nothing created or changed. No cycle user-journey pass recorded.
- Agent verified current selected target is development, public publishedConfig
  resource matches impressive-dove-748.convex.site/mcp, cycle read/write switches
  both true, high-impact switch unset. Source constructs cycle backends per HTTP
  request; local expected catalog is four foundation + four cycle reads + five
  cycle writes = 13. Actual deployed authenticated tools/list not independently
  captured; do not assert host caching as confirmed cause.
- Shared browser profile is signed out of Claude; cannot inspect authenticated
  connector settings there. No credential extraction, synthetic live user grant
  or auth bypass attempted. Focused SDK/router catalog tests being checked.
- Next grouped diagnostic: inspect actual Spendly Dev Tool permissions count in
  Customize > Connectors; refresh/reopen UI, use Always available in a new chat,
  then ask a read-only natural-language test-cycle lookup. Do not disconnect,
  reauthorize or rerun creation while availability is unresolved.
- Official UI references consulted: https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities
  and https://support.claude.com/en/articles/13730515-manage-claude-s-tool-access .
- Focused local cycle SDK/HTTP suites passed (see cycle-catalog-check.log).
  These prove local gated tool wiring; they are not actual Claude catalog proof.

### Natural-language cycle discovery recovered

- PASS for batch A preflight: user reports exact-name searches for both test
  cycles returned no matches and complete cycle listing contained one unrelated
  historical cycle. No changes made. Existing non-test cycle intentionally not
  copied into this evidence record or selected as a write target.
- Confirms actual Claude cycle search/list now available. Settings tool count and
  exact refresh action were not supplied; do not claim all 13 tools independently
  inspected or caching conclusively diagnosed. Create/update availability still
  requires actual operations, not inference from successful reads.
- Next: continue natural-language test-cycle creation, date boundary readback,
  rename, safe empty-cycle date edit, second cycle, ordering/adjacency and overlap
  rejection. Only newly labelled disposable cycles may be changed.

### Natural-language batch A — cycle user journeys

- PASS, user reports all eight steps ran; only expected error was CYCLE_OVERLAP.
  Only labelled disposable cycles changed. No categories copied or cycles deleted.
- A created as MCP TEST 20261020 CYCLE A with stored range
  [2099-01-01,2099-02-01), revision 1. Readback showed inclusive start and exclusive
  end. Renamed MCP TEST 20261020 JANUARY, revision 2, dates retained; safe empty-cycle
  start edit to 2099-01-02 produced revision 3, end unchanged at 2099-02-01.
- B created MCP TEST 20261020 CYCLE B, range [2099-02-01,2099-03-01), revision 1.
  Correct ordering and predecessor/successor links reported; non-test historical
  cycle remained unchanged. Stable IDs remain in user's chat; shortened IDs not
  treated as usable future operation arguments.
- Overlap [2099-01-10,2099-01-21) rejected at prepare with CYCLE_OVERLAP, nonretryable;
  no prepared ID, commit or alternative dates. Complete final list contained both
  intended test cycles plus one unrelated existing cycle; overlap name absent.
- Separate deliberately invalid-range natural-language scenario (catalog A9) not
  executed in this eight-step batch; do not silently count it as passed.
- Preparing ordinary read/write/report development switches for remaining planned
  customer journeys, reducing repeated host catalog refreshes. High-impact stays
  off; no new grants or record effects performed by agent. Fixture-only constraint
  from user's dataset choice continues to govern every actual write request.
- Ordinary switch updates succeeded on confirmed development target:
  EXPENSE_READS/WRITES, CATEGORY_READS/WRITES, ACCOUNT_READS/WRITES,
  TAG_READS/WRITES, EXPENSE_EDITS, CYCLE_COPY, REPORTS, PREFERENCES_WRITES.
  Cycle switches remain true. High-impact readback remains not enabled. No new
  data writes or grant changes by agent. Host metadata refresh may be needed.
- Natural-language batch B planned: create type and four test categories/plans,
  list/readback, edit type/color/icon and category name, hide/restore, explicit
  type/icon/plan clears, zero-vs-no-plan distinction and final totals/usage.
  All changes restricted to labelled categories under the disposable January cycle;
  expected final plans 100+50+0 INR and one missing plan, no expenses created.

### Natural-language batch B partial failure — grouped category creation

- User stopped after step 2, with read-only inspection afterward. Step 1 saved
  Essentials type #2563EB at revision 1; Food saved under January at revision 1,
  INR plan 100, Essentials type, icon null, visible, no expenses. Type usage 1.
- Travel commit returned REVISION_CONFLICT; failed status receipt and category
  listing confirmed no Travel. User prepared Food/Travel before committing both
  together; both proposals had order 0. No retries/repairs/rollback or non-test
  writes. Steps 3–10 skipped: Zero/No Plan and all later edits not executed.
- Source and existing regression confirm intended append snapshot revalidation:
  preparing independent category creates at the same list state, then committing
  one invalidates the later proposal. Existing tests reproduce failure and also
  cover serial prepare/commit creations and immutable failed receipt replay.
  Local command: category-writes.test.ts filtered to concurrent append validation
  and immutable replay/separate intentions; 2 focused tests passed.
- This is a customer-workflow guidance gap; no ownership, money, snapshot,
  freshness or ordering guard is weakened. Updated server instructions and
  category prepare/commit descriptions to finish each category/type creation
  before preparing the next in the same ordered collection. Never reprepare an
  uncertain write; known failed attempts require fresh explicit intent.
- Next recovery batch must preserve Essentials and Food, explicitly request fresh
  creation only for missing Travel/Zero/No Plan, then complete skipped edits.
  Failed Travel receipt remains failed; no record repair by agent.
- Full pnpm mcp:check passed: 1,466 backend, 91 web, 280 CLI tests; scripts,
  types, Knip, 158-file Biome, runtime references and whitespace. Guidance-only
  backend update deployed to existing development target with typecheck at local
  22:35:14. No schema/grant/rollout or user-record changes by agent.
- Live natural-language recovery remains pending after connector metadata refresh;
  do not mark original multi-create request successful from local tests alone.

### Natural-language batch B recovery — categories, types and plans

- PASS, user reports all nine recovery steps completed, no errors/skips, each
  saved mutation independently read back; only disposable test records touched.
  Essentials and Food were preserved, not recreated. Missing Travel/Zero/No Plan
  were prepared/committed sequentially with orders 1/2/3, all succeeded.
- Essentials renamed Basics, color #16A34A, revision 2; shared category type
  readback reflected rename before it was explicitly detached from Food.
- Food icon set then cleared along with category type; both final null, plan100
  INR and name preserved, revision 3. Travel renamed Transport, hidden, verified
  excluded from default listing and present with hidden inclusion; restored and
  renamed Travel, visible, plan50 INR, no type, revision 5.
- Zero: explicit known INR plan0, revision 1. No Plan: temporary INR20 confirmed
  saved at revision2, then amount/currency cleared to null, moneyStatus unset,
  revision3. Confirms zero and missing plan are distinct.
- Final plans sum150 INR; Basics remains saved, usage0 categories/0 cycles.
  No expenses, balances or deletions affected. This supports live natural-language
  recovery with the revised sequential creation guidance; original grouped
  preparation conflict remains recorded rather than erased as a pass.
- Next account batch: snapshot original default, create labelled asset type and
  INR/USD accounts with explicit dated opening balances, verify opening ledger,
  edit metadata/clear appearance, reject referenced-type nature change, test
  liability negative opening, then grouped-currency readback. No default change,
  expense, transfer/reconciliation or archive/delete in this batch.

### ChatGPT read-only natural-language batch blocked by catalog

- User reports successful context and read-only permissions, no warnings or
  changes. Cycle/date reads, category/hidden/plan reads, Basics type/color/usage,
  financial summary and comparison could not run because necessary methods are
  absent from this connection's exposed tools. Record 1–5 BLOCKED, not failed data
  assertions; permission check6 PASS. No invented totals or tool results.
- Claude currently rate-limited until user-reported 03:30 availability; no account
  batch completion evidence supplied. Do not assume any test account was created.
- Agent rechecked development flags: cycle/category/account/tag reads and reports
  true, high-impact false. Source gate does not require ordinary write for these
  read methods. ChatGPT should not be upgraded just to retrieve reports.
- Official OpenAI documentation confirms custom MCP connection Refresh followed
  by a new conversation after tool/metadata changes:
  https://developers.openai.com/plugins/deploy/connect-chatgpt .
- Next: Refresh existing Spendly Dev plugin metadata in ChatGPT, inspect updated
  tools, then new chat using Spendly Dev and rerun the same read-only batch.
  Avoid deletion/reconnection or scope expansion as first response. If Refresh
  still exposes only foundation tools, retain blocker and inspect actual catalog.

### ChatGPT read-only batch rerun — all six checks passed

- User supplied successful live results after the refresh guidance. The exact
  refresh action was not separately reported; the earlier missing-tool blocker
  is resolved for these tested capabilities in the new result.
- Cycle exact-name searches complete and unambiguous: JANUARY stored range
  [2099-01-02,2099-02-01), CYCLE B [2099-02-01,2099-03-01); both upcoming.
- January complete category coverage, including hidden: Food INR100, Travel
  INR50, Zero explicit INR0, No Plan amount/currency null. All four visible,
  zero hidden and zero expenses. Missing plan and explicit zero remain distinct.
- Basics color #16A34A; complete all-cycle usage shows zero categories, hidden
  categories and cycles. Type remains saved and unused.
- January report: INR planned150, spent0, remaining150; four categories, three
  planned, one unplanned, zero expenses; partial plan state. Zero counts as
  planned, unset does not. No other currency group reported.
- Complete comparison, including uncategorized spending: CYCLE B has no
  categories or expenses and no plan data. Each January category is missing
  from B, distinct from January's saved zero and unset plan. No pages remain.
- Permissions read true, create/edit false, high-impact false. All six checks
  user-reported PASS, no unavailable capabilities/errors, no data modifications.
  This establishes live ChatGPT read/report evidence without write expansion;
  it does not establish write acceptance or full inventory coverage.
- Next: account/type/opening-ledger natural-language batch on the ordinary-write
  Claude connection. No account creation evidence yet; preflight exact-name
  checks must stop on existing fixtures to prevent duplicate records.

### Account batch — preflight passed, writes blocked by current grant

- User reports step1 PASS: original default account ID captured in the test
  conversation; complete searches including archived accounts found none of the
  five test account names or two account type names. No duplicate ambiguity.
- Current connection reports read true, create/edit false, high-impact false.
  Host used was not specified. Do not assume the earlier Claude write grant was
  downgraded or that a server write authorization check failed.
- Steps2–12 BLOCKED/skipped; zero write attempts, creations or modifications.
  No write error code exists, and the expected referenced-type rejection was
  not tested. Opening balances and grouped totals remain untested.
- Next use the previously write-enabled Claude connection, freshly check its
  permissions, and repeat complete duplicate checks before creation. If ordinary
  access is absent, use explicit platform reauthorization requesting spendly:write
  and opt into create/edit only. High-impact must remain off. A context flag alone
  does not initiate host authorization; do not revoke a working read grant just
  to upgrade. If the consent checkbox is absent or browser setup is unavailable,
  stop and report that blocker rather than loop or use an obsolete tunnel URL.
