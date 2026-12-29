import { LoaderCircle, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Saves a form, across its full width. */
export function SubmitButton({
	busyLabel,
	icon: Icon,
	isDisabled = false,
	isSubmitting,
	label,
}: {
	busyLabel: string;
	icon: LucideIcon;
	isDisabled?: boolean;
	isSubmitting: boolean;
	label: string;
}) {
	const text = isSubmitting ? busyLabel : label;
	return (
		<Button
			className="w-full"
			disabled={isSubmitting || isDisabled}
			size="lg"
			type="submit"
		>
			{isSubmitting ? (
				<LoaderCircle className="animate-spin" data-icon="inline-start" />
			) : (
				<Icon data-icon="inline-start" />
			)}
			{text}
		</Button>
	);
}
