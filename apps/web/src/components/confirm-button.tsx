import type { ReactNode } from "react";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

/** Asks before acting; meant for the footer of an editor. */
export function ConfirmButton({
	actionLabel,
	children,
	description,
	disabled,
	isDestructive = false,
	onConfirm,
	title,
}: {
	actionLabel: string;
	children: ReactNode;
	description: string;
	disabled?: boolean;
	isDestructive?: boolean;
	onConfirm: () => Promise<void> | void;
	title: string;
}) {
	return (
		<AlertDialog>
			<AlertDialogTrigger asChild>
				<Button
					className={
						isDestructive
							? "text-destructive hover:text-destructive"
							: undefined
					}
					disabled={disabled}
					type="button"
					variant="outline"
				>
					{children}
				</Button>
			</AlertDialogTrigger>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>{title}</AlertDialogTitle>
					<AlertDialogDescription>{description}</AlertDialogDescription>
				</AlertDialogHeader>
				<AlertDialogFooter>
					<AlertDialogCancel>Cancel</AlertDialogCancel>
					<AlertDialogAction
						onClick={onConfirm}
						variant={isDestructive ? "destructive" : "default"}
					>
						{actionLabel}
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}
