import { fail } from "./errors";

/** An HTTP action checks its own clock even if Convex cached the receipt query. */
export function retainReceipt<T extends { expiresAt: number }>(receipt: T): T {
	return receipt.expiresAt > Date.now() ? receipt : fail("RESOURCE_NOT_FOUND");
}
