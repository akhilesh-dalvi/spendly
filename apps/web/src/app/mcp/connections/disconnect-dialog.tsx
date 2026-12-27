"use client";

import { type MouseEvent, useCallback, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { type McpConnection, safeMcpError } from "@/lib/mcp-linking";

export function DisconnectDialog({
	connection,
	disabled,
	onRevoke,
}: {
	connection: McpConnection;
	disabled: boolean;
	onRevoke: (id: string) => Promise<void>;
}) {
	const [open, setOpen] = useState(false);
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const busy = useRef<boolean>(false);
	const handleDisconnect = useCallback(
		async (event: MouseEvent<HTMLButtonElement>) => {
			event.preventDefault();
			if (busy.current) {
				return;
			}
			busy.current = true;
			setPending(true);
			setError(null);
			try {
				await onRevoke(connection.id);
				setOpen(false);
			} catch {
				setError(safeMcpError("revoke"));
			} finally {
				busy.current = false;
				setPending(false);
			}
		},
		[connection.id, onRevoke]
	);
	const handleOpenChange = useCallback((next: boolean) => {
		if (!busy.current) {
			setOpen(next);
			setError(null);
		}
	}, []);
	return (
		<AlertDialog onOpenChange={handleOpenChange} open={open}>
			<AlertDialogTrigger asChild>
				<Button
					aria-label={`Disconnect ${connection.clientName}`}
					className="shrink-0"
					disabled={disabled}
					size="sm"
					type="button"
					variant="destructive-ghost"
				>
					Disconnect
				</Button>
			</AlertDialogTrigger>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>
						Disconnect{" "}
						<bdi className="break-words">{connection.clientName}</bdi>?
					</AlertDialogTitle>
					<AlertDialogDescription>
						This app won’t be able to start new requests or finish actions
						waiting for approval. Requests already running may finish. The app
						may keep data you’ve already shared.
					</AlertDialogDescription>
				</AlertDialogHeader>
				{Boolean(error) && (
					<Alert variant="destructive">
						<AlertDescription role="alert">{error}</AlertDescription>
					</Alert>
				)}
				<AlertDialogFooter>
					<AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
					<AlertDialogAction
						disabled={pending}
						onClick={handleDisconnect}
						variant="destructive"
					>
						{pending ? "Disconnecting…" : "Disconnect"}
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}
