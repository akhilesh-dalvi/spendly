import { env } from "@spendly/env/web";
import { ArrowRight } from "lucide-react";
import type { Metadata, Route } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import FooterSection from "@/components/footer";
import { createMarketingMetadata } from "@/lib/seo";

export const metadata: Metadata = createMarketingMetadata({
	description:
		"What Spendly keeps and why, who handles it, how optional usage analytics works, and how to delete your data.",
	path: "/privacy",
	title: "Privacy Policy",
});

// Change this whenever the meaning of the page changes.
const lastUpdated = { date: "2026-12-31", label: "31 December 2026" };

/** Readers keep their place on this page, so links that leave it open a new tab. */
function NewTabLink({ children, href }: { children: ReactNode; href: string }) {
	return (
		<Link href={href as Route} rel="noopener noreferrer" target="_blank">
			{children}
			<span className="sr-only"> (opens in a new tab)</span>
		</Link>
	);
}

/** Separates the places to click, such as Settings > Security. */
function NextStep() {
	return (
		<>
			<ArrowRight
				aria-hidden
				className="inline size-3.5 align-[-0.1em] text-muted-foreground"
			/>
			<span className="sr-only">then</span>
		</>
	);
}

// Every statement here must match what the code does.
export default function PrivacyPage() {
	const analyticsEnabled = env.NEXT_PUBLIC_POSTHOG_ENABLED === true;
	const settingsLink = <NewTabLink href="/settings">Settings</NewTabLink>;

	return (
		<main className="flex-1" id="main-content">
			<article className="prose mx-auto max-w-3xl px-6 py-16 md:py-24">
				<h1 className="not-prose mb-8 text-balance font-semibold text-4xl text-foreground tracking-tight md:text-6xl">
					Privacy Policy
				</h1>
				<ul>
					<li>We keep what you add so we can show it back to you.</li>
					<li>
						We don't sell your data, show ads or use your data to train AI
						models.
					</li>
					<li>
						Usage analytics is optional. It never includes your amounts,
						balances, notes or names.
					</li>
					<li>You can delete your data at any time.</li>
				</ul>
				<p>
					Last updated{" "}
					<time dateTime={lastUpdated.date}>{lastUpdated.label}</time>. If we
					change this page, we'll update this date.
				</p>

				<h2>What we keep and why</h2>
				<ul>
					<li>
						<strong>Your account:</strong> your email signs you in. Your name
						and photo show which account you're using.
					</li>
					<li>
						<strong>What you add:</strong> expenses, accounts, balances,
						transfers, notes, categories, tags and cycles, to show your
						spending.
					</li>
					<li>
						<strong>Your settings:</strong> currency, time zone and analytics
						choice, so Spendly works the way you want.
					</li>
					<li>
						<strong>Connected tools:</strong> sign-ins for the CLI and AI
						agents, and short-lived records of their changes, so nothing is
						saved twice.
					</li>
					<li>
						<strong>In your browser:</strong> your sign-in, theme, table layout
						and privacy choice, so you don't set them on every visit. With
						analytics on, also which of our links brought you here, for up to
						six months. While you sign up, the tab also remembers which account
						that visit belongs to, until you choose whether to share usage or
						close the tab.
					</li>
				</ul>
				<p>We keep what you add until you delete it or your account.</p>

				<h2>Who handles it</h2>
				<ul>
					<li>
						<NewTabLink href="https://www.convex.dev/legal/privacy">
							Convex
						</NewTabLink>{" "}
						stores your account details, settings and what you add.
					</li>
					<li>
						<NewTabLink href="https://clerk.com/legal/privacy">
							Clerk
						</NewTabLink>{" "}
						signs you in. It holds your email, name, photo, and the devices and
						IP addresses you use.
					</li>
					<li>
						<NewTabLink href="https://vercel.com/legal/privacy-notice">
							Vercel
						</NewTabLink>{" "}
						runs the website and sees your IP address.
					</li>
					<li>
						<NewTabLink href="https://sentry.io/privacy/">Sentry</NewTabLink>{" "}
						reports errors and slow pages, without your personal or financial
						details.
					</li>
					<li>
						<NewTabLink href="https://posthog.com/privacy">PostHog</NewTabLink>{" "}
						handles usage analytics in the EU, only if you agree.
					</li>
				</ul>
				<p>
					Each name links to its privacy policy. These services may store data
					outside your country. We share data with anyone else only if the law
					requires it.
				</p>
				<p>
					If you use an AI agent, what it reads, including your amounts, may go
					to its AI provider. We can't delete those copies, so{" "}
					<NewTabLink href="/docs/cli/ai-agents#before-you-start">
						check its settings first
					</NewTabLink>
					.
				</p>

				<h2>Usage analytics</h2>
				<p>
					{analyticsEnabled
						? "This shows us which features people use. It only runs if you say yes."
						: "Usage analytics is currently turned off for everyone. When it's on, it only runs if you say yes."}
				</p>
				<ul>
					<li>
						<strong>We send</strong> which features you use, whether on the web,
						the CLI or an AI agent, which of our links brought you here, which
						of our public pages you saw first, roughly how long your first
						expense took after signing up, and an ID that isn't your name or
						email.
					</li>
					<li>
						<strong>We never send</strong> amounts, balances, notes, names,
						emails, full page addresses or screen recordings.
					</li>
					<li>
						<strong>We keep it</strong> for 12 months. Removal can take a little
						longer, and PostHog's backups keep it for about two more weeks.
					</li>
				</ul>
				<p>
					Turn it off any time in {settingsLink} <NextStep />{" "}
					<strong>Help improve Spendly</strong>
					{analyticsEnabled
						? ", with Privacy preferences at the bottom of this page,"
						: ""}{" "}
					or{" "}
					<NewTabLink href="/docs/cli#analytics-privacy">
						from the CLI
					</NewTabLink>
					. This doesn't delete what was already sent. Each browser has its own
					choice. We ask again after six months, or if what we collect changes.
				</p>

				<h2>Delete or copy your data</h2>
				<ul>
					<li>
						<strong>Only analytics:</strong> {settingsLink} <NextStep />{" "}
						<strong>Delete analytics data</strong>. It can take a week or more
						to finish.
					</li>
					<li>
						<strong>Your whole account:</strong> {settingsLink} <NextStep />{" "}
						<strong>Manage profile</strong> <NextStep />{" "}
						<strong>Security</strong> <NextStep />{" "}
						<strong>Delete account</strong>. This can't be undone. We keep only
						a code that stops the account from coming back and a record of the
						deletion, without your name, email or spending.
					</li>
					<li>
						<strong>Anything else:</strong> email us for a copy of your data, or
						to have it corrected or deleted.
					</li>
				</ul>

				<h2>Contact</h2>
				<p>
					Email{" "}
					<a href="mailto:akhilesh@akhileshdalvi.com">
						akhilesh@akhileshdalvi.com
					</a>
					. We keep your message so we can reply. You can also use{" "}
					<NewTabLink href="https://github.com/akhilesh-dalvi/spendly/issues">
						GitHub issues
					</NewTabLink>
					, but they're public, so leave out private details.
				</p>
			</article>
			<FooterSection />
		</main>
	);
}
