import { Badge } from "@/components/ui/badge";

/** Neutral on purpose: tags store no color, unlike category types. */
export function TagBadge({ name }: { name: string }) {
	return (
		<Badge
			className="inline-block min-w-0 max-w-full shrink truncate rounded-md align-middle"
			title={name}
			variant="secondary"
		>
			{name}
		</Badge>
	);
}
