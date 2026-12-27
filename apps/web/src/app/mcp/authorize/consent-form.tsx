"use client";

import { type FormEvent, useCallback, useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import {
	type ApprovalArgs,
	type AuthorizationDisplay,
	callbackHostname,
	permissionApprovalArgs,
} from "@/lib/mcp-linking";
import { initialPermissions, PermissionFields } from "../permission-fields";

function preventOutsideDismiss(event: { preventDefault: () => void }) {
	event.preventDefault();
}

export function ConsentForm({
	display,
	identity,
	pending,
	onAllow,
	onDeny,
}: {
	display: AuthorizationDisplay;
	identity: string;
	pending: boolean;
	onAllow: (args: ApprovalArgs) => Promise<void>;
	onDeny: () => Promise<void>;
}) {
	const [permissions, setPermissions] = useState(
		initialPermissions(display.requestedScopes)
	);
	const handleEscape = useCallback(
		(event: KeyboardEvent) => {
			event.preventDefault();
			if (!pending) {
				onDeny();
			}
		},
		[onDeny, pending]
	);
	const handleSubmit = useCallback(
		async (event: FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			const args = permissionApprovalArgs(display, permissions);
			if (!pending && args) {
				await onAllow(args);
			}
		},
		[display, onAllow, pending, permissions]
	);
	return (
		<Dialog open>
			<DialogContent
				className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
				onEscapeKeyDown={handleEscape}
				onInteractOutside={preventOutsideDismiss}
				showCloseButton={false}
			>
				<form
					aria-busy={pending}
					className="flex flex-col gap-5"
					onSubmit={handleSubmit}
				>
					<DialogHeader>
						<DialogTitle>
							Connect <bdi className="break-words">{display.clientName}</bdi> to
							Spendly?
						</DialogTitle>
						<DialogDescription>
							You’ll share Spendly data from {identity} with this app. Check
							that you trust <bdi>{callbackHostname(display)}</bdi>. You can
							change access later under Manage.
						</DialogDescription>
					</DialogHeader>
					<PermissionFields
						disabled={pending}
						onChange={setPermissions}
						permissions={permissions}
						scopes={display.requestedScopes}
					/>
					<DialogFooter>
						<Button
							disabled={pending}
							onClick={onDeny}
							type="button"
							variant="outline"
						>
							Cancel
						</Button>
						<Button disabled={pending} type="submit">
							{pending ? "Connecting…" : "Allow"}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
