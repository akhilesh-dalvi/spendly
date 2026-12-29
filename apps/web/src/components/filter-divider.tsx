import { Separator } from "@/components/ui/separator";

/** Left out where filters wrap, as it would end up at the edge of a line. */
export function FilterDivider() {
	return (
		<Separator
			className="mx-1 data-[orientation=vertical]:h-5 max-[1100px]:hidden"
			orientation="vertical"
		/>
	);
}
