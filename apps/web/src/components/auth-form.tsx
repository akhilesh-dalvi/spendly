"use client";

import { ClerkFailed, ClerkLoaded, ClerkLoading } from "@clerk/nextjs";
import { type ReactNode, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

const reload = () => window.location.reload();

export function AuthFormSkeleton({ fields }: { fields: readonly string[] }) {
	return (
		<div className="space-y-6 px-1" role="status">
			<span className="sr-only">Loading…</span>
			<div className="flex flex-col items-center gap-2">
				<Skeleton className="h-6 w-44" />
				<Skeleton className="h-4 w-60" />
			</div>
			<Skeleton className="h-10 w-full" />
			{fields.map((field) => (
				<div className="space-y-2" key={field}>
					<Skeleton className="h-4 w-24" />
					<Skeleton className="h-10 w-full" />
				</div>
			))}
			<Skeleton className="h-10 w-full" />
		</div>
	);
}

// A phone's keyboard would cover the page.
const HAS_KEYBOARD = "(min-width: 1024px) and (pointer: fine)";

/** Puts the cursor in a field of Clerk's form, as soon as it is there. */
export function FocusField({ selector }: { selector: string }) {
	useEffect(() => {
		if (!window.matchMedia(HAS_KEYBOARD).matches) {
			return;
		}
		/** Whether the cursor is in the field, or somewhere else on the page. */
		const focus = () => {
			if (document.activeElement === document.body) {
				document.querySelector<HTMLInputElement>(selector)?.focus();
			}
			return document.activeElement !== document.body;
		};
		if (focus()) {
			return;
		}
		// Clerk adds its form later, and hides it until it is complete. A hidden
		// field can't be focused, so its style matters too.
		const observer = new MutationObserver(() => {
			if (focus()) {
				observer.disconnect();
			}
		});
		observer.observe(document.body, {
			attributeFilter: ["style"],
			childList: true,
			subtree: true,
		});
		return () => observer.disconnect();
	}, [selector]);
	return null;
}

/** Shows one of Clerk's forms, and says so while it can't be shown. */
export function AuthForm({
	children,
	fields,
}: {
	children: ReactNode;
	/** The fields to hold space for while loading. */
	fields: readonly string[];
}) {
	return (
		<>
			<ClerkLoading>
				<AuthFormSkeleton fields={fields} />
			</ClerkLoading>
			<ClerkLoaded>{children}</ClerkLoaded>
			<ClerkFailed>
				<div className="space-y-4 text-center" role="alert">
					<div className="space-y-1">
						<h1 className="font-semibold text-lg">Couldn’t load this page</h1>
						<p className="text-muted-foreground text-sm">
							Check your connection and try again.
						</p>
					</div>
					<Button onClick={reload}>Try again</Button>
				</div>
			</ClerkFailed>
		</>
	);
}
