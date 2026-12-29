import { describe, expect, it } from "vitest";
import { getNewExpenseProps } from "./new-expense";

describe("new expense links", () => {
	it("reads the account, category and cycle", () => {
		expect(
			getNewExpenseProps(
				new URLSearchParams("accountId=cash&categoryId=food&cycle=july")
			)
		).toEqual({
			cycleId: "july",
			defaultValues: { accountId: "cash", categoryId: "food" },
		});
	});

	it.each(["", "cycle="])("leaves everything to the form for %j", (search) => {
		expect(getNewExpenseProps(new URLSearchParams(search))).toEqual({
			defaultValues: {},
		});
	});
});
