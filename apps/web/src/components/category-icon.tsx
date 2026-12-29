/** A category's emoji in a box tinted with its type's color. */
export function CategoryIcon({
	color,
	icon,
}: {
	color: string | null | undefined;
	icon: string;
}) {
	return (
		<span
			className="flex size-6 shrink-0 items-center justify-center rounded-md border bg-background text-xs"
			style={
				color
					? { backgroundColor: `${color}15`, borderColor: `${color}30` }
					: undefined
			}
		>
			{icon}
		</span>
	);
}
