"use client";

import {
	type ConnectionPermissions,
	legacyPermissions,
} from "@spendly/backend/convex/mcp/permissionContracts";
import {
	type FormEvent,
	type ReactElement,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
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
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@/components/ui/dialog";
import type { McpConnection } from "@/lib/mcp-linking";
import { permissionSaveError, samePermissions } from "@/lib/mcp-permissions";
import { PermissionFields } from "../permission-fields";

function preventOutsideDismiss(event: { preventDefault: () => void }) {
	event.preventDefault();
}

export function PermissionsDialog({
	connection,
	trigger,
	onSave,
	onReload,
}: {
	connection: McpConnection;
	trigger: ReactElement;
	onSave: (
		connection: McpConnection,
		permissions: ConnectionPermissions
	) => Promise<void>;
	onReload: (id: string) => Promise<McpConnection>;
}) {
	const [snapshot, setSnapshot] = useState(connection);
	const [draft, setDraft] = useState(
		connection.permissions ?? legacyPermissions(connection.scopes)
	);
	const [open, setOpen] = useState(false);
	const [discard, setDiscard] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const busy = useRef<boolean>(false);
	const dirty = !samePermissions(
		draft,
		snapshot.permissions ?? legacyPermissions(snapshot.scopes)
	);
	useEffect(() => {
		if (!(open && dirty)) {
			return;
		}
		const warn = (event: BeforeUnloadEvent) => {
			event.preventDefault();
		};
		window.addEventListener("beforeunload", warn);
		return () => window.removeEventListener("beforeunload", warn);
	}, [dirty, open]);

	const changeOpen = useCallback(
		(next: boolean) => {
			if (busy.current) {
				return;
			}
			if (!next && dirty) {
				setDiscard(true);
				return;
			}
			if (next) {
				setSnapshot(connection);
				setDraft(
					connection.permissions ?? legacyPermissions(connection.scopes)
				);
				setError(null);
			}
			setOpen(next);
		},
		[connection, dirty]
	);
	const handleSubmit = useCallback(
		async (event: FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			if (busy.current || !dirty) {
				return;
			}
			busy.current = true;
			setSaving(true);
			setError(null);
			try {
				await onSave(snapshot, draft);
				setOpen(false);
			} catch (cause) {
				setError(permissionSaveError(cause));
			} finally {
				busy.current = false;
				setSaving(false);
			}
		},
		[dirty, draft, onSave, snapshot]
	);
	const reload = useCallback(async () => {
		if (busy.current) {
			return;
		}
		busy.current = true;
		setSaving(true);
		try {
			const latest = await onReload(snapshot.id);
			setSnapshot(latest);
			setDraft(latest.permissions ?? legacyPermissions(latest.scopes));
			setError(null);
		} catch {
			setError("We couldn’t load the latest permissions. Try again.");
		} finally {
			busy.current = false;
			setSaving(false);
		}
	}, [onReload, snapshot.id]);
	const handleCancel = useCallback(() => changeOpen(false), [changeOpen]);
	const handleDiscard = useCallback(() => {
		setDiscard(false);
		setOpen(false);
	}, []);
	return (
		<Dialog onOpenChange={changeOpen} open={open}>
			<DialogTrigger asChild>{trigger}</DialogTrigger>
			<DialogContent
				className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
				onInteractOutside={preventOutsideDismiss}
				showCloseButton={!saving}
			>
				<form
					aria-busy={saving}
					className="flex flex-col gap-5"
					onSubmit={handleSubmit}
				>
					<DialogHeader>
						<DialogTitle>
							<bdi className="break-words">{connection.clientName}</bdi>{" "}
							permissions
						</DialogTitle>
						<DialogDescription>
							Choose what this app can see or change.
						</DialogDescription>
					</DialogHeader>
					<PermissionFields
						disabled={saving}
						onChange={setDraft}
						permissions={draft}
						scopes={snapshot.scopes}
					/>
					{Boolean(error) && (
						<Alert variant="destructive">
							<AlertDescription>
								<p role="alert">{error}</p>
								<Button
									disabled={saving}
									onClick={reload}
									size="sm"
									type="button"
									variant="outline"
								>
									Load latest permissions
								</Button>
							</AlertDescription>
						</Alert>
					)}
					<DialogFooter>
						<Button
							disabled={saving}
							onClick={handleCancel}
							type="button"
							variant="outline"
						>
							Cancel
						</Button>
						<Button disabled={saving || !dirty} type="submit">
							{saving ? "Saving…" : "Save"}
						</Button>
					</DialogFooter>
				</form>
				<AlertDialog onOpenChange={setDiscard} open={discard}>
					<AlertDialogContent>
						<AlertDialogHeader>
							<AlertDialogTitle>Discard your changes?</AlertDialogTitle>
							<AlertDialogDescription>
								Your permission changes haven’t been saved.
							</AlertDialogDescription>
						</AlertDialogHeader>
						<AlertDialogFooter>
							<AlertDialogCancel>Keep editing</AlertDialogCancel>
							<AlertDialogAction onClick={handleDiscard}>
								Discard changes
							</AlertDialogAction>
						</AlertDialogFooter>
					</AlertDialogContent>
				</AlertDialog>
			</DialogContent>
		</Dialog>
	);
}
