import Link from "next/link";
import type { ReactNode } from "react";
import { AuthShowcase } from "@/components/auth-showcase";
import { Logo } from "@/components/logo";

/** The form, with a look at the app beside it where there is room. */
export function AuthPage({
	children,
	footer,
	hasSteps = false,
}: {
	/** The form. */
	children: ReactNode;
	footer?: ReactNode;
	/** Explains how Spendly works, for people who are new to it. */
	hasSteps?: boolean;
}) {
	return (
		<div
			className="flex min-h-svh flex-col lg:grid lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]"
			data-slot="auth-page"
		>
			{/* First for keyboards and screen readers, though it is on the right. */}
			<div className="flex flex-1 flex-col px-5 py-5 sm:px-8 lg:order-last lg:px-10 lg:py-8">
				<Link
					aria-label="Spendly home"
					className="w-fit rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background"
					href="/"
				>
					<Logo />
				</Link>
				<main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-8">
					{children}
					{footer}
				</main>
			</div>
			<aside
				aria-label="A look at Spendly"
				className="sticky top-0 hidden h-svh border-r bg-muted/40 p-8 lg:block"
			>
				<AuthShowcase hasSteps={hasSteps} />
			</aside>
		</div>
	);
}
