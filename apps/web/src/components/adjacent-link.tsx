import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button";

/** An arrow to the same page one step back or ahead, if there is one. */
export function AdjacentLink({
	direction,
	href,
	label,
	title,
}: {
	direction: "next" | "previous";
	/** Missing at either end. */
	href?: Route;
	label: string;
	/** Where it leads. */
	title?: string;
}) {
	const icon = direction === "next" ? <ChevronRight /> : <ChevronLeft />;
	return href ? (
		<Button asChild size="icon-sm" variant="outline">
			<Link
				aria-label={title ? `${label}: ${title}` : label}
				href={href}
				title={title}
			>
				{icon}
			</Link>
		</Button>
	) : (
		<Button aria-label={label} disabled size="icon-sm" variant="outline">
			{icon}
		</Button>
	);
}
