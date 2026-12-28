// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.
import type { Doc } from "../_generated/dataModel";

export const DELETION_BATCH_SIZE = 10;
export const DELETION_GRACE_MS = 120_000;
export const DELETION_LEASE_MS = 120_000;
export const DELETION_RETRY_MS = 15 * 60_000;

/** One-way guard against webhook/token replay; never used for measurement. */
export async function deletionSubjectHash(subject: string): Promise<string> {
	const bytes = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(`spendly-account-deletion-v1:${subject}`)
	);
	return Array.from(new Uint8Array(bytes), (byte) =>
		byte.toString(16).padStart(2, "0")
	).join("");
}

export function userAllowsCollection(user: Doc<"users"> | null): boolean {
	return Boolean(
		user &&
			user.deletedAt === undefined &&
			user.analyticsDeletionAt === undefined
	);
}
