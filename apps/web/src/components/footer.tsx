import { SignedIn, SignedOut } from "@clerk/nextjs";
import type { Route } from "next";
import Link from "next/link";
import { PrivacyPreferencesButton } from "./privacy-preferences-button";

const links = [
	{
		href: "/",
		title: "Home",
	},
	{
		href: "/features",
		title: "Features",
	},
	{
		href: "/pricing",
		title: "Pricing",
	},
	{
		href: "/about",
		title: "About",
	},
	{
		href: "/faqs",
		title: "FAQs",
	},
	{
		href: "/privacy",
		title: "Privacy",
	},
	{
		href: "/terms",
		title: "Terms",
	},
];

export default function FooterSection() {
	return (
		<footer className="border-b bg-background py-12">
			<div className="mx-auto max-w-5xl px-6">
				<div className="flex flex-wrap items-center justify-between gap-6">
					<div className="order-last flex flex-col gap-1 text-center md:order-first md:text-left">
						<span className="font-semibold text-sm">Spendly</span>
						<span className="text-muted-foreground text-xs">
							A calmer way to track spending · © {new Date().getFullYear()}
						</span>
						<PrivacyPreferencesButton />
					</div>
					<div className="order-first flex flex-wrap justify-center gap-6 text-sm md:order-last">
						{links.map((link) => (
							<Link
								className="block text-muted-foreground duration-150 hover:text-primary"
								href={link.href as Route}
								key={link.href}
							>
								<span>{link.title}</span>
							</Link>
						))}
						<SignedOut>
							<Link
								className="block text-muted-foreground duration-150 hover:text-primary"
								href={"/sign-in" as Route}
							>
								<span>Sign in</span>
							</Link>
							<Link
								className="block text-muted-foreground duration-150 hover:text-primary"
								href={"/sign-up" as Route}
							>
								<span>Sign up</span>
							</Link>
						</SignedOut>
						<SignedIn>
							<Link
								className="block text-muted-foreground duration-150 hover:text-primary"
								href={"/dashboard" as Route}
							>
								<span>Dashboard</span>
							</Link>
						</SignedIn>
					</div>
				</div>
			</div>
		</footer>
	);
}
