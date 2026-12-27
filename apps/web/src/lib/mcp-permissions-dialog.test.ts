import { defaultPermissions } from "@spendly/backend/convex/mcp/permissionContracts";
import { ConvexError } from "convex/values";
import {
	Children,
	createElement,
	isValidElement,
	type ReactElement,
	type ReactNode,
} from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DisconnectDialog } from "../app/mcp/connections/disconnect-dialog";
import { PermissionsDialog } from "../app/mcp/connections/permissions-dialog";
import { PermissionFields } from "../app/mcp/permission-fields";
import { AlertDialog, AlertDialogAction } from "../components/ui/alert-dialog";
import { Dialog } from "../components/ui/dialog";
import {
	HIGH_IMPACT_SCOPE,
	type McpConnection,
	READ_SCOPE,
	WRITE_SCOPE,
} from "./mcp-linking";

// Exercise the dialog handlers and state transitions without a browser or a new DOM dependency.
const hooks = vi.hoisted(() => ({ cursor: 0, slots: [] as unknown[] }));
vi.mock("react", async (importOriginal) => {
	const actual = await importOriginal<typeof import("react")>();
	return {
		...actual,
		useCallback: <T>(callback: T) => callback,
		useEffect: vi.fn(),
		useRef: (value: unknown) => {
			const { cursor: index } = hooks;
			hooks.cursor += 1;
			if (!(index in hooks.slots)) {
				hooks.slots[index] = { current: value };
			}
			return hooks.slots[index];
		},
		useState: (initial: unknown) => {
			const { cursor: index } = hooks;
			hooks.cursor += 1;
			if (!(index in hooks.slots)) {
				hooks.slots[index] = initial;
			}
			return [
				hooks.slots[index],
				(value: unknown) => {
					hooks.slots[index] = value;
				},
			];
		},
	};
});
beforeEach(() => {
	hooks.cursor = 0;
	hooks.slots = [];
	vi.stubGlobal("React", { createElement });
});
afterEach(() => vi.unstubAllGlobals());
function findProps<T>(tree: ReactNode, type: unknown): T {
	for (const child of Children.toArray(tree)) {
		if (!isValidElement<{ children?: ReactNode }>(child)) {
			continue;
		}
		if (child.type === type) {
			return child.props as T;
		}
		try {
			return findProps<T>(child.props.children, type);
		} catch {
			/* Search the next branch. */
		}
	}
	throw new Error("Element not found");
}
const original: McpConnection = {
	clientName: "ChatGPT",
	createdAt: 1,
	expiresAt: Date.now() + 60_000,
	id: "connection",
	permissions: defaultPermissions("full"),
	permissionsRevision: 3,
	scopes: [READ_SCOPE, WRITE_SCOPE, HIGH_IMPACT_SCOPE],
};
const changed = { ...defaultPermissions("full"), editRecords: false };
function fixture(onSave = vi.fn(async () => await Promise.resolve())) {
	const props = {
		connection: original,
		onReload: vi.fn(async () => ({
			...original,
			permissions: defaultPermissions("read"),
			permissionsRevision: 4,
		})),
		onSave,
		trigger: createElement("button", { type: "button" }, "Permissions"),
	};
	const render = (): ReactElement => {
		hooks.cursor = 0;
		return PermissionsDialog(props);
	};
	const setOpen = (open: boolean) =>
		findProps<{ onOpenChange: (next: boolean) => void }>(
			render(),
			Dialog
		).onOpenChange(open);
	const edit = () =>
		findProps<Parameters<typeof PermissionFields>[0]>(
			render(),
			PermissionFields
		).onChange(changed);
	const submit = async () =>
		await findProps<{
			onSubmit: (event: { preventDefault: () => void }) => Promise<void>;
		}>(render(), "form").onSubmit({ preventDefault: vi.fn() });
	return { edit, props, render, setOpen, submit };
}
it("does not save unchanged permissions and asks before discarding edits", async () => {
	const f = fixture();
	f.setOpen(true);
	await f.submit();
	expect(f.props.onSave).not.toHaveBeenCalled();
	f.edit();
	f.setOpen(false);
	expect(findProps<{ open: boolean }>(f.render(), Dialog).open).toBe(true);
	expect(findProps<{ open: boolean }>(f.render(), AlertDialog).open).toBe(true);
});
it("keeps pending saves open, locks duplicate submissions, and closes only after acceptance", async () => {
	let complete: () => void = () => {
		throw new Error("Save has not started");
	};
	const onSave = vi.fn(
		async () =>
			await new Promise<void>((resolve) => {
				complete = resolve;
			})
	);
	const f = fixture(onSave);
	f.setOpen(true);
	f.edit();
	const saving = f.submit();
	expect(
		findProps<{ disabled: boolean }>(f.render(), PermissionFields).disabled
	).toBe(true);
	f.setOpen(false);
	await f.submit();
	expect(onSave).toHaveBeenCalledExactlyOnceWith(original, changed);
	expect(findProps<{ open: boolean }>(f.render(), Dialog).open).toBe(true);
	complete();
	await saving;
	expect(findProps<{ open: boolean }>(f.render(), Dialog).open).toBe(false);
});
it("submits the edited snapshot even if the parent receives a newer policy", async () => {
	const f = fixture();
	f.setOpen(true);
	f.edit();
	f.props.connection = {
		...original,
		permissions: defaultPermissions("read"),
		permissionsRevision: 4,
	};
	await f.submit();
	expect(f.props.onSave).toHaveBeenCalledExactlyOnceWith(original, changed);
});

it("keeps a disconnect pending and blocks duplicate actions until acceptance", async () => {
	let complete: () => void = () => {
		throw new Error("Disconnect has not started");
	};
	const onRevoke = vi.fn(
		async () =>
			await new Promise<void>((resolve) => {
				complete = resolve;
			})
	);
	const render = () => {
		hooks.cursor = 0;
		return DisconnectDialog({
			connection: original,
			disabled: false,
			onRevoke,
		});
	};
	const setOpen = (open: boolean) =>
		findProps<{
			onOpenChange: (next: boolean) => void;
		}>(render(), AlertDialog).onOpenChange(open);
	const click = () =>
		findProps<{
			onClick: (event: { preventDefault: () => void }) => Promise<void>;
		}>(render(), AlertDialogAction).onClick({ preventDefault: vi.fn() });
	setOpen(true);
	const disconnecting = click();
	setOpen(false);
	await click();
	expect(onRevoke).toHaveBeenCalledExactlyOnceWith(original.id);
	expect(findProps<{ open: boolean }>(render(), AlertDialog).open).toBe(true);
	expect(
		findProps<{ disabled: boolean }>(render(), AlertDialogAction).disabled
	).toBe(true);
	complete();
	await disconnecting;
	expect(findProps<{ open: boolean }>(render(), AlertDialog).open).toBe(false);
});

it("retains choices and keeps the dialog open when saving fails", async () => {
	const onSave = vi.fn(
		async () =>
			await Promise.reject(new ConvexError({ code: "REVISION_CONFLICT" }))
	);
	const f = fixture(onSave);
	f.setOpen(true);
	f.edit();
	await f.submit();
	expect(findProps<{ open: boolean }>(f.render(), Dialog).open).toBe(true);
	expect(
		findProps<Parameters<typeof PermissionFields>[0]>(
			f.render(),
			PermissionFields
		).permissions
	).toEqual(changed);
	expect(findProps<{ children: string }>(f.render(), "p").children).toContain(
		"changed elsewhere"
	);
	expect(
		findProps<{ disabled: boolean }>(f.render(), PermissionFields).disabled
	).toBe(false);
});
