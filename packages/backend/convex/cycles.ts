import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import { scheduleAnalyticsOutcome } from "./domain/analyticsQueue";
import {
	addUnassignedExpenses,
	haveDatesChanged,
	moveOutExpenses,
	previewCycleDates,
} from "./domain/cycleExpenses";
import {
	commitCycleCreate,
	commitCycleDelete,
	commitCycleUpdate,
	prepareCycleCreate,
	prepareCycleDelete,
	prepareCycleUpdate,
} from "./domain/cycleOperations";
import { validateLocalDate } from "./domain/dates";
import {
	findCycleForDate,
	getCurrentUser,
	validateCycleOwnership,
} from "./helpers";

export const list = query({
	args: {},
	handler: async (ctx) => {
		const user = await getCurrentUser(ctx);
		return await ctx.db
			.query("expense_cycles")
			.withIndex("by_userId_dates", (q) => q.eq("userId", user._id))
			.order("desc")
			.collect();
	},
});

export const create = mutation({
	args: {
		categoryPlannedOverrides: v.optional(
			v.array(
				v.object({
					id: v.id("categories"),
					plannedAmount: v.optional(v.number()),
				})
			)
		),
		copyCategoryIds: v.optional(v.array(v.id("categories"))),
		copyFromCycleId: v.optional(v.id("expense_cycles")),
		endDate: v.string(),
		includePlannedAmounts: v.optional(v.boolean()),
		name: v.string(),
		startDate: v.string(),
	},
	handler: async (ctx, args) => {
		const user = await getCurrentUser(ctx);

		const prepared = await prepareCycleCreate(ctx, user._id, {
			...args,
			endDateExclusive: args.endDate,
		});
		const cycle = await commitCycleCreate(ctx, user._id, prepared, "web");
		await addUnassignedExpenses(ctx, cycle);
		return cycle;
	},
});

export const saveOnboardingCycle = mutation({
	args: {
		cycleId: v.optional(v.id("expense_cycles")),
		endDate: v.string(),
		name: v.string(),
		startDate: v.string(),
	},
	handler: async (ctx, args) => {
		const user = await getCurrentUser(ctx);
		const input = {
			endDateExclusive: args.endDate,
			name: args.name,
			startDate: args.startDate,
		};
		const savedCycleId = args.cycleId ?? user.onboardingCycleId;
		let cycleId: Id<"expense_cycles">;
		if (savedCycleId) {
			const prepared = await prepareCycleUpdate(
				ctx,
				user._id,
				savedCycleId,
				input
			);
			const cycle = await commitCycleUpdate(ctx, prepared, "web");
			await addUnassignedExpenses(ctx, cycle);
			cycleId = cycle._id;
		} else {
			const prepared = await prepareCycleCreate(ctx, user._id, input);
			const cycle = await commitCycleCreate(ctx, user._id, prepared, "web");
			await addUnassignedExpenses(ctx, cycle);
			cycleId = cycle._id;
		}
		await ctx.db.patch(user._id, {
			onboardingCycleId: cycleId,
			onboardingStep: user.onboardingPath === "plan" ? "categories" : "account",
		});
		if (!savedCycleId || user.onboardingStep === "cycle") {
			await scheduleAnalyticsOutcome(ctx, {
				deduplicationKey: `onboarding:cycle:${cycleId}`,
				event: "onboarding_step_completed",
				flags: { path: user.onboardingPath, step: "cycle" },
				source: "web",
				userId: user._id,
			});
		}
		return cycleId;
	},
	returns: v.id("expense_cycles"),
});

export const update = mutation({
	args: {
		endDate: v.optional(v.string()),
		id: v.id("expense_cycles"),
		/** Without this, expenses outside the new dates stay in the cycle. */
		moveOutExpenses: v.optional(v.boolean()),
		name: v.optional(v.string()),
		startDate: v.optional(v.string()),
	},
	handler: async (ctx, args) => {
		const user = await getCurrentUser(ctx);
		const prepared = await prepareCycleUpdate(ctx, user._id, args.id, {
			endDateExclusive: args.endDate,
			name: args.name,
			startDate: args.startDate,
		});
		const { after, before } = prepared;
		const datesChanged = haveDatesChanged(before, after);
		if (datesChanged && args.moveOutExpenses) {
			await moveOutExpenses(ctx, before, after);
		}
		const cycle = await commitCycleUpdate(ctx, prepared, "web");
		if (datesChanged) {
			await addUnassignedExpenses(ctx, after);
		}
		return cycle;
	},
});

export const remove = mutation({
	args: { id: v.id("expense_cycles") },
	handler: async (ctx, args) => {
		const user = await getCurrentUser(ctx);
		const prepared = await prepareCycleDelete(ctx, user._id, args.id);
		await commitCycleDelete(ctx, user, prepared);
		return { success: true };
	},
});

const expenseTotalsFields = { amount: v.number(), count: v.number() };

/** Which expenses would join or leave a cycle if it had these dates. */
export const previewDates = query({
	args: {
		endDate: v.string(),
		id: v.optional(v.id("expense_cycles")),
		startDate: v.string(),
	},
	handler: async (ctx, args) => {
		const user = await getCurrentUser(ctx);
		const dates = {
			endDate: validateLocalDate(args.endDate),
			startDate: validateLocalDate(args.startDate),
		};
		const cycle = args.id
			? await validateCycleOwnership(ctx, args.id, user._id)
			: undefined;
		return await previewCycleDates(ctx, user._id, dates, cycle);
	},
	returns: v.object({
		joining: v.object(expenseTotalsFields),
		leaving: v.object({ ...expenseTotalsFields, losingCategory: v.number() }),
	}),
});

export const get = query({
	args: { cycleId: v.id("expense_cycles") },
	handler: async (ctx, args) => {
		const user = await getCurrentUser(ctx);
		return await validateCycleOwnership(ctx, args.cycleId, user._id);
	},
});

export const getCurrent = query({
	args: { date: v.optional(v.string()) },
	handler: async (ctx, args) => {
		const user = await getCurrentUser(ctx);
		const dateToCheck = args.date || new Date().toISOString().split("T")[0];
		return await findCycleForDate(ctx, user._id, dateToCheck);
	},
});
