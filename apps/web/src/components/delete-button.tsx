import { Trash2 } from "lucide-react";
import { ConfirmButton } from "@/components/confirm-button";

export function DeleteButton({
	onDelete,
	...props
}: {
	description: string;
	disabled?: boolean;
	onDelete: () => Promise<void> | void;
	title: string;
}) {
	return (
		<ConfirmButton
			{...props}
			actionLabel="Delete"
			isDestructive
			onConfirm={onDelete}
		>
			<Trash2 data-icon="inline-start" />
			Delete
		</ConfirmButton>
	);
}
