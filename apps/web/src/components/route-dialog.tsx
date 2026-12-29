"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useCallback, useState } from "react";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";

/** A form that has its own address, shown over the page it was opened from. */
export function RouteDialog({
	children,
	description,
	title,
}: {
	/** Gets a function that closes the dialog, such as after saving. */
	children: (close: () => void) => ReactNode;
	description: string;
	title: string;
}) {
	const router = useRouter();
	const [open, setOpen] = useState(true);
	const changeOpen = useCallback(
		(next: boolean) => {
			setOpen(next);
			if (!next) {
				router.back();
			}
		},
		[router]
	);
	const close = useCallback(() => changeOpen(false), [changeOpen]);
	return (
		<Dialog onOpenChange={changeOpen} open={open}>
			<DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
				<DialogHeader>
					<DialogTitle>{title}</DialogTitle>
					<DialogDescription>{description}</DialogDescription>
				</DialogHeader>
				{children(close)}
			</DialogContent>
		</Dialog>
	);
}
