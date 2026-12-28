import { env } from "@spendly/env/web";
import type { Metadata, Route } from "next";
import Link from "next/link";
import FooterSection from "@/components/footer";
import { createMarketingMetadata } from "@/lib/seo";

export const metadata: Metadata = createMarketingMetadata({
	description:
		"How optional Spendly analytics works, what it excludes, and how to withdraw or request analytics deletion.",
	path: "/privacy",
	title: "Privacy",
});

const sections = [
	{
		body: "Browser measurement starts only after an explicit browser grant. Rejecting it does not affect expense tracking. Signed-in browser tracking also needs your separate signed-in analytics preference. That preference covers successful web, CLI, and agent operations; a browser-only grant never permits CLI or agent analytics. Deployment enable flags are not consent.",
		title: "Two separate, optional choices",
	},
	{
		body: "Spendly sends allowlisted product events and operation outcomes, a pseudonymous browser identity or signed-in analytics identifier, and validated campaign attribution. It does not send expense amounts, balances, notes, names, or raw URLs. Automatic page capture, autocapture, session recordings, surveys, and analytics exception capture are disabled. The browser SDK uses memory rather than persistent vendor cookies; Spendly separately stores consent, limited expiring attribution, and session deduplication state.",
		title: "What analytics sends",
	},
	{
		body: "Optional analytics uses the EU PostHog service. Browser consent has a fixed six-month expiry from your choice, not a rolling expiry extended by visits. Expiry or a revised notice requires a new choice. Analytics events expire after 12 months. PostHog deletes expired events in batches, so removal can take longer, and deleted events can remain in its backups for about two weeks. Local consent expiry does not erase events already sent to PostHog.",
		title: "Provider and retention",
	},
	{
		body: "Privacy preferences can reject browser measurement on this device. Settings can withdraw the signed-in preference across web, CLI, and agents. Withdrawal stops future collection; it is not deletion of existing analytics. Requests already dispatched cannot be recalled. The separate Delete analytics data action in Settings requests erasure of your signed-in analytics, including linked PostHog identities and events, and blocks future capture and new grants until completion. It does not delete expenses, other financial data, or your Clerk account. Pending or blocked status is not completion; server or vendor configuration failures may require a later retry.",
		title: "Withdrawal and analytics deletion",
	},
	{
		body: "Deleting your account through Clerk account management starts a separate workflow that blocks access and removes your Spendly financial and analytics records. Vendor erasure is asynchronous and requires confirmation. Minimal one-way hashed guards and erasure receipts remain only to prevent deleted-account recreation and track erasure status, not for analytics. Pending requests retain the vendor identifiers needed to finish erasure; those identifiers are removed on completion. Analytics-only deletion keeps a minimal withdrawn preference and increasing generation so old queued work cannot revive. Any later explicit opt-in uses a fresh analytics identity.",
		title: "Account deletion and erasure records",
	},
	{
		body: "Authentication, application preferences, and storage remembering your privacy choice are necessary for the service and are not optional product analytics. Restricted Sentry error monitoring is separate from PostHog consent: it filters identity, financial payloads, cookies, request bodies, raw error messages, and breadcrumbs. Safe stacks, route templates, operation tags, and available request IDs may remain. Rejecting analytics does not sign you out or disable these necessary services.",
		title: "Necessary services are separate",
	},
] as const;

export default function PrivacyPage() {
	return (
		<main className="flex-1" id="main-content">
			<div className="mx-auto flex max-w-4xl flex-col gap-10 px-6 py-16">
				<header className="flex flex-col gap-4">
					<h1 className="font-semibold text-4xl tracking-tight">
						Privacy and optional analytics
					</h1>
					<p className="text-muted-foreground">
						Your financial records are not product analytics. This notice
						describes Spendly's analytics choices and their limits.
					</p>
				</header>
				{sections.map((section) => (
					<section className="flex flex-col gap-3" key={section.title}>
						<h2 className="font-semibold text-2xl">{section.title}</h2>
						<p className="text-muted-foreground leading-7">{section.body}</p>
					</section>
				))}
				<section className="flex flex-col gap-3">
					<h2 className="font-semibold text-2xl">
						Manage choices and get help
					</h2>
					<p>
						{env.NEXT_PUBLIC_POSTHOG_ENABLED === true
							? "Use Privacy preferences below for this browser, or"
							: "Optional analytics is currently turned off, so there is no browser choice to make. Use"}{" "}
						<Link className="underline" href={"/settings" as Route}>
							Settings
						</Link>{" "}
						for signed-in withdrawal and analytics deletion. The{" "}
						<Link
							className="underline"
							href={"/docs/cli#analytics-privacy" as Route}
						>
							CLI analytics status and withdrawal guide
						</Link>{" "}
						explains command-line usage and analytics controls.
					</p>
					<p>
						For privacy questions or requests, email{" "}
						<a className="underline" href="mailto:akhilesh@akhileshdalvi.com">
							akhilesh@akhileshdalvi.com
						</a>
						. You can delete your signed-in analytics yourself in Settings. For
						other problems, use{" "}
						<a
							className="underline"
							href="https://github.com/akhilesh-dalvi/spendly/issues"
						>
							GitHub issues
						</a>
						. They are public, so do not post account identifiers, financial
						records, or other private information there.
					</p>
				</section>
			</div>
			<FooterSection />
		</main>
	);
}
