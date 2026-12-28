import { describe, expect, it, vi } from "vitest";
import { verifyPublicationMode } from "./verify-publication-mode.mjs";

const environment = (version = "0.3.1") => ({
	RELEASE_VERSION: version,
	SOURCE_COMMIT: "a".repeat(40),
});

const packageMetadata = {
	"dist-tags": { latest: "0.3.0", next: "0.3.0" },
	name: "spendly",
	versions: { "0.3.0": {} },
};

describe("staged publication state", () => {
	it("accepts a new version of the existing public package", async () => {
		await expect(
			verifyPublicationMode(environment(), async () =>
				Response.json(packageMetadata)
			)
		).resolves.toBeUndefined();
	});

	it("refuses to stage an existing version again", async () => {
		await expect(
			verifyPublicationMode(environment("0.3.0"), async () =>
				Response.json(packageMetadata)
			)
		).rejects.toThrow("already published");
	});

	it.each(["0.1.0", "0.1.1", "0.1.2"])(
		"does not touch the registry for %s",
		async (version) => {
			const request = vi.fn();
			await expect(
				verifyPublicationMode(environment(version), request)
			).rejects.toThrow("Historical bootstrap");
			expect(request).not.toHaveBeenCalled();
		}
	);

	it.each(["latest", "next"])(
		"refuses to stage an older version than %s",
		async (tag) => {
			await expect(
				verifyPublicationMode(environment(), async () =>
					Response.json({
						...packageMetadata,
						"dist-tags": { ...packageMetadata["dist-tags"], [tag]: "0.3.10" },
					})
				)
			).rejects.toThrow(`newer than the current npm ${tag} tag`);
		}
	);

	it.each([404, 429, 500])(
		"fails closed on registry status %d",
		async (status) => {
			await expect(
				verifyPublicationMode(
					environment(),
					async () => new Response(null, { status })
				)
			).rejects.toThrow("Unexpected npm package state");
		}
	);

	it("does not mistake a malformed registry response for a new version", async () => {
		await expect(
			verifyPublicationMode(environment(), async () =>
				Response.json({ name: "spendly" })
			)
		).rejects.toThrow("Unexpected npm package metadata");
	});
});
