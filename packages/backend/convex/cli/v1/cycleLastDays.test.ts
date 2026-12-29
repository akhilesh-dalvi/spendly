// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.

import { convexTest } from "convex-test";
import { expect, it } from "vitest";
import { api, internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import { forEachSequential } from "../../lib/async";
import schema from "../../schema";
import { modules } from "../../test.setup";

const migrate = internal.cli.v1.maintenance.restoreCycleLastDays;

const setup = async () => {
	const test = convexTest(schema, modules);
	const owner = test.withIdentity({ subject: "last-day-owner" });
	const stranger = test.withIdentity({ subject: "last-day-stranger" });
	await owner.mutation(api.users.create, { email: "owner@example.test" });
	await stranger.mutation(api.users.create, { email: "other@example.test" });
	const addCycle = async (startDate: string, endDate: string) =>
		(
			await owner.mutation(api.cycles.create, {
				endDate,
				name: `${startDate} cycle`,
				startDate,
			})
		)._id;
	const addExpense = async (date: string) =>
		(
			await owner.mutation(api.expenses.create, {
				accountId: null,
				amount: 10,
				date,
			})
		)._id;
	const getEnd = async (cycleId: Id<"expense_cycles">) =>
		(await owner.query(api.cycles.get, { cycleId })).endDate;
	return { addCycle, addExpense, getEnd, owner, stranger, test };
};

it("lists first, then gives a month its last day and the expenses on it", async () => {
	const { addCycle, addExpense, getEnd, owner, stranger, test } = await setup();
	const october = await addCycle("2026-10-01", "2026-10-31");
	const lastDay = await addExpense("2026-10-31");
	const outside = await addExpense("2026-11-01");
	const foreign = await stranger.mutation(api.expenses.create, {
		accountId: null,
		amount: 99,
		date: "2026-10-31",
	});
	const change = {
		cycleId: october,
		endDate: "2026-10-31",
		expenses: 1,
		newEndDate: "2026-11-01",
		startDate: "2026-10-01",
	};

	expect(await test.mutation(migrate, { apply: false })).toEqual({
		changes: [change],
		continueCursor: null,
		isDone: true,
		needsReview: [],
	});
	expect(await getEnd(october)).toBe("2026-10-31");

	expect(await test.mutation(migrate, { apply: true })).toMatchObject({
		changes: [change],
	});
	expect(await getEnd(october)).toBe("2026-11-01");
	expect(
		await owner.query(api.expenses.get, { expenseId: lastDay })
	).toMatchObject({ amount: 10, cycleId: october, date: "2026-10-31" });
	expect(
		(await owner.query(api.expenses.get, { expenseId: outside })).cycleId
	).toBeUndefined();
	expect(
		(await stranger.query(api.expenses.get, { expenseId: foreign._id })).cycleId
	).toBeUndefined();
	expect(
		(await owner.query(api.aggregations.getCycleSummary, { cycleId: october }))
			.totalSpent
	).toBe(10);
	expect(await test.mutation(migrate, { apply: true })).toMatchObject({
		changes: [],
	});
});

it("closes a one-day gap before the next cycle", async () => {
	const { addCycle, getEnd, test } = await setup();
	const first = await addCycle("2026-10-25", "2026-11-24");
	const second = await addCycle("2026-11-25", "2026-12-25");
	const third = await addCycle("2026-12-25", "2027-01-25");
	await test.mutation(migrate, { apply: true });
	expect(await getEnd(first)).toBe("2026-11-25");
	// These already met the next cycle, or have no next one to meet.
	expect(await getEnd(second)).toBe("2026-12-25");
	expect(await getEnd(third)).toBe("2027-01-25");
});

it("leaves correct, CLI and unclear cycles alone, and reports unclear ones", async () => {
	const { addCycle, addExpense, getEnd, test } = await setup();
	const correct = await addCycle("2026-08-01", "2026-09-01");
	const viaCli = await addCycle("2026-09-01", "2026-09-30");
	const unclear = await addCycle("2026-10-05", "2026-10-18");
	const unclearButEmpty = await addCycle("2026-11-05", "2026-11-18");
	await addExpense("2026-10-18");
	await test.run(async ({ db }) => {
		await db.patch(viaCli, { lastModifiedSource: "cli" });
	});
	expect(await test.mutation(migrate, { apply: true })).toMatchObject({
		changes: [],
		needsReview: [unclear],
	});
	await forEachSequential(
		[
			[correct, "2026-09-01"],
			[viaCli, "2026-09-30"],
			[unclear, "2026-10-18"],
			[unclearButEmpty, "2026-11-18"],
		] as const,
		async ([cycleId, endDate]) => {
			expect(await getEnd(cycleId)).toBe(endDate);
		}
	);
});
