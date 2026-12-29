import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "../../components/ui/button";

export const metadata: Metadata = {
	referrer: "no-referrer",
	robots: { follow: false, index: false },
	title: "AI connections | Spendly",
};

export default function McpLayout({ children }: { children: React.ReactNode }) {
	return (
		<main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col gap-8 px-4 py-10">
			<nav aria-label="Spendly AI connections" className="flex flex-wrap gap-2">
				<Button asChild size="sm" variant="ghost">
					<Link href="/dashboard">Spendly</Link>
				</Button>
				<Button asChild size="sm" variant="ghost">
					<Link href="/mcp">Connect AI</Link>
				</Button>
			</nav>
			{children}
		</main>
	);
}
