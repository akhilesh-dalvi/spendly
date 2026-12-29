"use client";

import { useUser } from "@clerk/nextjs";
import {
	type ConnectionPermissions,
	legacyPermissions,
	permissionLabel,
} from "@spendly/backend/convex/mcp/permissionContracts";
import { useConvex, useConvexAuth, useMutation } from "convex/react";
import { SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import {
	type ReactElement,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { Alert, AlertDescription } from "../../../components/ui/alert";
import { Badge } from "../../../components/ui/badge";
import { Button, buttonVariants } from "../../../components/ui/button";
import { Card, CardContent } from "../../../components/ui/card";
import { Empty, EmptyHeader, EmptyTitle } from "../../../components/ui/empty";
import { Skeleton } from "../../../components/ui/skeleton";
import {
	listConnections,
	revokeConnection,
	updateConnectionPermissions,
} from "../../../lib/mcp-api";
import {
	connectionStatus,
	type McpConnection,
	parseConnections,
	safeMcpError,
} from "../../../lib/mcp-linking";
import { ConnectionIcon } from "../connection-icon";
import { DisconnectDialog } from "./disconnect-dialog";
import { PermissionsDialog } from "./permissions-dialog";

function ConnectionRow({
	connection,
	disabled,
	onRevoke,
	renderPermissions,
}: {
	connection: McpConnection;
	disabled: boolean;
	onRevoke: (id: string) => Promise<void>;
	renderPermissions?: (
		connection: McpConnection,
		trigger: ReactElement
	) => ReactElement;
}) {
	const status = connectionStatus(connection);
	const statusLabel = status === "Revoked" ? "Disconnected" : status;
	const summary = (
		<span className="flex min-w-0 flex-1 items-center gap-3">
			<ConnectionIcon name={connection.clientName} />
			<span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
				<bdi className="break-words font-medium text-sm">
					{connection.clientName}
				</bdi>
				<Badge variant="secondary">
					{permissionLabel(
						connection.permissions ?? legacyPermissions(connection.scopes)
					)}
				</Badge>
				{status !== "Active" && <Badge variant="outline">{statusLabel}</Badge>}
			</span>
		</span>
	);
	return (
		<li className="flex items-center gap-2">
			{renderPermissions && status === "Active" ? (
				renderPermissions(
					connection,
					<Button
						aria-label={`Permissions for ${connection.clientName}`}
						className="h-auto min-w-0 flex-1 justify-start whitespace-normal py-3 pr-0 pl-0 text-left hover:bg-transparent hover:text-inherit dark:hover:bg-transparent"
						disabled={disabled}
						type="button"
						variant="ghost"
					>
						{summary}
						<span className={buttonVariants({ size: "sm", variant: "ghost" })}>
							<SlidersHorizontal aria-hidden="true" data-icon="inline-start" />
							Permissions
						</span>
					</Button>
				)
			) : (
				<span className="flex min-w-0 flex-1 py-3">{summary}</span>
			)}
			{status === "Active" && (
				<div className="flex shrink-0 items-center gap-2">
					<DisconnectDialog
						connection={connection}
						disabled={disabled}
						onRevoke={onRevoke}
					/>
				</div>
			)}
		</li>
	);
}

export function ConnectionRows({
	connections,
	disabled,
	onRevoke,
	renderPermissions,
}: {
	connections: McpConnection[];
	disabled: boolean;
	onRevoke: (id: string) => Promise<void>;
	renderPermissions?: (
		connection: McpConnection,
		trigger: ReactElement
	) => ReactElement;
}) {
	return (
		<Card className="py-0">
			<CardContent className="px-4">
				<ul aria-label="Connected apps" className="divide-y">
					{connections.map((connection) => (
						<ConnectionRow
							connection={connection}
							disabled={disabled}
							key={connection.id}
							onRevoke={onRevoke}
							renderPermissions={renderPermissions}
						/>
					))}
				</ul>
			</CardContent>
		</Card>
	);
}

function NoConnections() {
	return (
		<Empty>
			<EmptyHeader>
				<EmptyTitle>No connections yet</EmptyTitle>
			</EmptyHeader>
		</Empty>
	);
}

export function ConnectionsClient() {
	const { isSignedIn, user } = useUser();
	return (
		<ConnectionList
			isSignedIn={isSignedIn === true}
			key={user?.id ?? "signed-out"}
		/>
	);
}

function ConnectionList({ isSignedIn }: { isSignedIn: boolean }) {
	const { isAuthenticated, isLoading } = useConvexAuth();
	const convex = useConvex();
	const revoke = useMutation(revokeConnection);
	const updatePermissions = useMutation(updateConnectionPermissions);
	const [connections, setConnections] = useState<McpConnection[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [revoking, setRevoking] = useState(false);
	const [updating, setUpdating] = useState(false);
	const busy = useRef<boolean>(false);
	const generation = useRef(0);

	const refresh = useCallback(async () => {
		generation.current += 1;
		const { current } = generation;
		setError(null);
		try {
			const result = parseConnections(await convex.query(listConnections, {}));
			if (current === generation.current) {
				setConnections(result);
				if (!result) {
					setError(safeMcpError("connections"));
				}
			}
		} catch {
			if (current === generation.current) {
				setError(safeMcpError("connections"));
				setConnections(null);
			}
		}
	}, [convex]);

	useEffect(() => {
		if (isAuthenticated) {
			refresh();
		}
		return () => {
			generation.current += 1;
		};
	}, [isAuthenticated, refresh]);

	const savePermissions = useCallback(
		async (connection: McpConnection, permissions: ConnectionPermissions) => {
			if (busy.current || !isAuthenticated) {
				throw new Error("Connection unavailable");
			}
			busy.current = true;
			setUpdating(true);
			setNotice(null);
			try {
				const result = await updatePermissions({
					connectionId: connection.id,
					expectedRevision: connection.permissionsRevision ?? 1,
					permissions,
				});
				setConnections(
					(current) =>
						current?.map((item) =>
							item.id === connection.id
								? {
										...item,
										permissions,
										permissionsRevision: result.permissionsRevision,
									}
								: item
						) ?? null
				);
				setNotice("Permissions saved.");
			} finally {
				busy.current = false;
				setUpdating(false);
			}
		},
		[isAuthenticated, updatePermissions]
	);
	const reloadConnection = useCallback(
		async (id: string) => {
			const latest = parseConnections(await convex.query(listConnections, {}));
			const connection = latest?.find((item) => item.id === id);
			if (!connection || connectionStatus(connection) !== "Active") {
				throw new Error("Connection unavailable");
			}
			setConnections(latest);
			return connection;
		},
		[convex]
	);

	const revokeGrant = useCallback(
		async (connectionId: string) => {
			if (busy.current || !isAuthenticated) {
				throw new Error("Connection unavailable");
			}
			busy.current = true;
			setRevoking(true);
			setError(null);
			setNotice(null);
			try {
				await revoke({ connectionId });
				setConnections(null);
				setNotice(
					"Disconnected. You can also remove Spendly from your AI app."
				);
				await refresh();
			} finally {
				busy.current = false;
				setRevoking(false);
			}
		},
		[isAuthenticated, refresh, revoke]
	);
	const renderPermissions = useCallback(
		(connection: McpConnection, trigger: ReactElement) => (
			<PermissionsDialog
				connection={connection}
				onReload={reloadConnection}
				onSave={savePermissions}
				trigger={trigger}
			/>
		),
		[reloadConnection, savePermissions]
	);

	return (
		<section aria-label="Your connections" className="flex flex-col gap-3">
			<div>
				<h2 className="font-semibold text-lg">Your connections</h2>
				<p className="text-muted-foreground text-sm">
					App names are supplied by the apps and aren’t verified by Spendly.
				</p>
			</div>
			{!(isLoading || isAuthenticated) &&
				(isSignedIn ? (
					<Alert>
						<AlertDescription>
							We couldn’t check your sign-in. Refresh to try again.
						</AlertDescription>
					</Alert>
				) : (
					<Button asChild className="self-start" variant="outline">
						<Link
							href={{ pathname: "/sign-in", query: { redirect_url: "/mcp" } }}
						>
							Sign in to manage connections
						</Link>
					</Button>
				))}
			{isAuthenticated && Boolean(notice) && <output>{notice}</output>}
			{isAuthenticated && Boolean(error) && (
				<Alert variant="destructive">
					<AlertDescription>
						{error}
						<Button
							className="self-start"
							onClick={refresh}
							size="sm"
							type="button"
							variant="outline"
						>
							Try again
						</Button>
					</AlertDescription>
				</Alert>
			)}
			{(isLoading || (isAuthenticated && !connections && !error)) && (
				<Skeleton aria-label="Loading connections" className="h-16 w-full" />
			)}
			{isAuthenticated && connections?.length === 0 && <NoConnections />}
			{isAuthenticated && connections && connections.length > 0 && (
				<ConnectionRows
					connections={connections}
					disabled={revoking || updating || Boolean(error)}
					onRevoke={revokeGrant}
					renderPermissions={renderPermissions}
				/>
			)}
		</section>
	);
}
