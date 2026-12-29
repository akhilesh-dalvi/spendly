import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

type Status = "active" | "archived" | "default" | "hidden";

const LABELS = {
	active: "Active",
	archived: "Archived",
	default: "Default",
	hidden: "Hidden from dashboard",
} as const;

/** One shape for every status. The default is an active one that stands out. */
export function StatusBadge({ status }: { status: Status }) {
	return (
		<Badge
			className={cn(
				"gap-1.5 rounded-md",
				status === "default" &&
					"border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
			)}
			variant="outline"
		>
			<span
				aria-hidden="true"
				className={cn(
					"size-1.5 rounded-full",
					status === "archived" || status === "hidden"
						? "bg-muted-foreground/60"
						: "bg-emerald-500"
				)}
			/>
			{LABELS[status]}
		</Badge>
	);
}
