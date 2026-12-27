"use client";

import {
	type ConnectionPermissions,
	defaultPermissions,
	permissionLabel,
	SENSITIVE_ACTIONS,
} from "@spendly/backend/convex/mcp/permissionContracts";
import { useCallback, useId } from "react";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
	canOfferFullAccess,
	HIGH_IMPACT_SCOPE,
	WRITE_SCOPE,
} from "@/lib/mcp-linking";

const POLICY_LABELS = {
	allow: "Allow in chat",
	blocked: "Blocked",
	review: "Ask in Spendly",
} as const;

export function initialPermissions(
	scopes: readonly string[]
): ConnectionPermissions {
	if (!scopes.includes(WRITE_SCOPE)) {
		return defaultPermissions("read");
	}
	return {
		...defaultPermissions("full"),
		...(scopes.includes(HIGH_IMPACT_SCOPE)
			? {}
			: ({
					archiveAccounts: "blocked",
					balances: "blocked",
					deleteRecords: "blocked",
				} as const)),
	};
}

function SensitiveActionField({
	action,
	id,
	disabled,
	permissions,
	onChange,
}: {
	action: (typeof SENSITIVE_ACTIONS)[number];
	id: string;
	disabled: boolean;
	permissions: ConnectionPermissions;
	onChange: (permissions: ConnectionPermissions) => void;
}) {
	const { key, label } = action;
	const handlePolicyChange = useCallback(
		(value: string) => {
			if (value === "allow" || value === "review" || value === "blocked") {
				onChange({ ...permissions, [key]: value });
			}
		},
		[key, onChange, permissions]
	);
	return (
		<Field
			className="justify-between"
			data-disabled={disabled}
			orientation="horizontal"
		>
			<FieldLabel htmlFor={`${id}-${key}`}>{label}</FieldLabel>
			<Select
				disabled={disabled}
				onValueChange={handlePolicyChange}
				value={permissions[key]}
			>
				<SelectTrigger className="shrink-0" id={`${id}-${key}`} size="sm">
					<SelectValue>{POLICY_LABELS[permissions[key]]}</SelectValue>
				</SelectTrigger>
				<SelectContent>
					<SelectGroup>
						<SelectItem value="allow">Allow in chat</SelectItem>
						<SelectItem value="review">Ask in Spendly</SelectItem>
						<SelectItem value="blocked">Blocked</SelectItem>
					</SelectGroup>
				</SelectContent>
			</Select>
		</Field>
	);
}

/** Shared by initial OAuth consent and the saved per-connection editor. */
export function PermissionFields({
	permissions,
	scopes,
	disabled = false,
	onChange,
}: {
	permissions: ConnectionPermissions;
	scopes: readonly string[];
	disabled?: boolean;
	onChange: (permissions: ConnectionPermissions) => void;
}) {
	const id = useId();
	const label = permissionLabel(permissions);
	const readOnly = label === "Read only";
	const fullAvailable = canOfferFullAccess(scopes);
	const writeAvailable = scopes.includes(WRITE_SCOPE);
	const preset = readOnly ? "read" : "full";
	const selected = label === "Custom access" ? "custom" : preset;
	const handleAccessChange = useCallback(
		(value: string) => {
			if (value === "read") {
				onChange(defaultPermissions("read"));
			}
			if (value === "full" && fullAvailable) {
				onChange(defaultPermissions("full"));
			}
			if (value === "write" && writeAvailable) {
				onChange(initialPermissions(scopes));
			}
		},
		[fullAvailable, onChange, scopes, writeAvailable]
	);
	const handleCreateChange = useCallback(
		(createRecords: boolean) => {
			onChange({ ...permissions, createRecords });
		},
		[onChange, permissions]
	);
	const handleEditChange = useCallback(
		(editRecords: boolean) => {
			onChange({ ...permissions, editRecords });
		},
		[onChange, permissions]
	);
	return (
		<FieldGroup className="gap-4">
			<Field
				className="justify-between"
				data-disabled={disabled}
				orientation="horizontal"
			>
				<FieldLabel htmlFor={`${id}-access`}>Access level</FieldLabel>
				<Select
					disabled={disabled || !writeAvailable}
					onValueChange={handleAccessChange}
					value={selected}
				>
					<SelectTrigger id={`${id}-access`} size="sm">
						<SelectValue>{label}</SelectValue>
					</SelectTrigger>
					<SelectContent>
						<SelectGroup>
							{fullAvailable && (
								<SelectItem value="full">Full access</SelectItem>
							)}
							{writeAvailable && !fullAvailable && (
								<SelectItem value="write">Create &amp; edit</SelectItem>
							)}
							{selected === "custom" && (
								<SelectItem disabled value="custom">
									Custom access
								</SelectItem>
							)}
							<SelectItem value="read">Read only</SelectItem>
						</SelectGroup>
					</SelectContent>
				</Select>
			</Field>
			{readOnly ? (
				<p className="text-muted-foreground text-sm">
					This app can view records but can’t change them.
				</p>
			) : (
				<>
					<Field
						className="justify-between"
						data-disabled={disabled}
						orientation="horizontal"
					>
						<FieldLabel htmlFor={`${id}-create`}>Create records</FieldLabel>
						<Switch
							checked={permissions.createRecords}
							disabled={disabled}
							id={`${id}-create`}
							onCheckedChange={handleCreateChange}
						/>
					</Field>
					<Field
						className="justify-between"
						data-disabled={disabled}
						orientation="horizontal"
					>
						<FieldLabel htmlFor={`${id}-edit`}>Edit records</FieldLabel>
						<Switch
							checked={permissions.editRecords}
							disabled={disabled}
							id={`${id}-edit`}
							onCheckedChange={handleEditChange}
						/>
					</Field>
					{scopes.includes(HIGH_IMPACT_SCOPE) &&
						SENSITIVE_ACTIONS.map((action) => (
							<SensitiveActionField
								action={action}
								disabled={disabled}
								id={id}
								key={action.key}
								onChange={onChange}
								permissions={permissions}
							/>
						))}
					<p className="text-muted-foreground text-sm">
						Actions set to Allow in chat won’t need a separate approval in
						Spendly.
					</p>
				</>
			)}
			{!fullAvailable && (
				<p className="text-muted-foreground text-sm">
					For more access, reconnect Spendly from your AI app and approve a new
					request.
				</p>
			)}
		</FieldGroup>
	);
}
