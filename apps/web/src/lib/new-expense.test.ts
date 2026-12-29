import { format } from "date-fns";
import { describe, expect, it } from "vitest";
import { getNewExpenseDefaults } from "./new-expense";

describe("new expense links", () => {
	it("reads the account, category and calendar day", () => {
		const { accountId, categoryId, date } = getNewExpenseDefaults(
			new URLSearchParams("accountId=cash&categoryId=food&date=2026-11-30")
		);
		expect([accountId, categoryId]).toEqual(["cash", "food"]);
		expect(date && format(date, "yyyy-MM-dd")).toBe("2026-11-30");
	});

	it.each(["", "date=", "date=soon", "date=2026-13-40"])(
		"leaves the date to the form for %j",
		(search) => {
			expect(getNewExpenseDefaults(new URLSearchParams(search)).date).toBe(
				undefined
			);
		}
	);
});
