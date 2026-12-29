import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Stays quiet beside the data and stands out only while it is changing it. */
export function ToolbarButton({
	active = false,
	className,
	...props
}: Omit<React.ComponentProps<typeof Button>, "size" | "variant"> & {
	active?: boolean;
}) {
	return (
		<Button
			className={cn(
				"font-normal data-[state=open]:bg-accent data-[state=open]:text-foreground",
				active ? "bg-accent text-foreground" : "text-muted-foreground",
				className
			)}
			variant="ghost"
			{...props}
		/>
	);
}
