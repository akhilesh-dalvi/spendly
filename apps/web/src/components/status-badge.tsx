import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

type Status =
	| "active"
	| "archived"
	| "current"
	| "default"
	| "hidden"
	| "past"
	| "upcoming";

const LABELS = {
	active: "Active",
	archived: "Archived",
	current: "Current",
	default: "Default",
	hidden: "Hidden from dashboard",
	past: "Past",
	upcoming: "Upcoming",
} as const;

const DOTS = {
	active: "bg-emerald-500",
	archived: "bg-muted-foreground/60",
	current: "bg-emerald-500",
	default: "bg-emerald-500",
	hidden: "bg-muted-foreground/60",
	past: "bg-muted-foreground/60",
	upcoming: "bg-sky-500",
} as const;

/** One shape for every status. The default and the current one stand out. */
export function StatusBadge({ status }: { status: Status }) {
	return (
		<Badge
			className={cn(
				"gap-1.5 rounded-md",
				(status === "default" || status === "current") &&
					"border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
			)}
			variant="outline"
		>
			<span
				aria-hidden="true"
				className={cn("size-1.5 rounded-full", DOTS[status])}
			/>
			{LABELS[status]}
		</Badge>
	);
}
