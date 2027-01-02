import { type Command, Option } from "commander";
import type { CliRuntime } from "../runtime.js";
import { registerAccountMutationCommands } from "./account-mutations.js";
import { registerCycleCommands } from "./cycles.js";
import { registerExpenseMutationCommands } from "./expense-mutations.js";

const EXPENSE_SORT_ORDERS = ["newest", "oldest", "highest", "lowest"] as const;
export type ExpenseSort = (typeof EXPENSE_SORT_ORDERS)[number];

const CYCLE_STATUSES = ["current", "upcoming", "past"] as const;
export type CycleListStatus = (typeof CYCLE_STATUSES)[number];

const collectOption = (value: string, previous: string[]): string[] => [
	...previous,
	value,
];

export const registerReadCommands = (
	program: Command,
	runtime: CliRuntime
): void => {
	program
		.command("context")
		.description("Show the current Spendly context")
		.option("--date <date>", "resolve context for YYYY-MM-DD")
		.action(async (options: { date?: string }, command: Command) => {
			const { runContext } = await import("./read-actions.js");
			await runContext(options, command, runtime);
		});

	const expenses = program
		.command("expenses")
		.description("Read Spendly expenses");
	expenses
		.command("get")
		.description("Get an expense by ID")
		.argument("[expense-id]", "stable expense ID")
		.option("--with-source", "include the recorded action origin")
		.action(
			async (
				expenseId: string | undefined,
				options: { withSource?: boolean },
				command: Command
			) => {
				const { runExpenseGet } = await import("./read-actions.js");
				await runExpenseGet(expenseId, options, command, runtime);
			}
		);
	const addExpenseFilters = (command: Command): Command =>
		command
			.option("--cycle-id <id>", "filter by cycle ID")
			.addOption(
				new Option("--cycle <name>", "filter by exact cycle name").conflicts(
					"cycleId"
				)
			)
			.option("--category-id <id>", "filter by category ID")
			.addOption(
				new Option(
					"--category <name>",
					"filter by exact category name"
				).conflicts(["categoryId", "uncategorized"])
			)
			.addOption(
				new Option(
					"--uncategorized",
					"show only uncategorized expenses"
				).conflicts(["category", "categoryId"])
			)
			.option("--account-id <id>", "filter by account ID")
			.addOption(
				new Option(
					"--account <name>",
					"filter by exact account name"
				).conflicts(["accountId", "unassigned"])
			)
			.addOption(
				new Option("--unassigned", "show only unassigned expenses").conflicts([
					"account",
					"accountId",
				])
			)
			.option(
				"--tag-id <id>",
				"require a tag ID; repeatable",
				collectOption,
				[]
			)
			.option(
				"--tag <name>",
				"require an exact tag name; repeatable",
				collectOption,
				[]
			)
			.option("--from <date>", "inclusive start date YYYY-MM-DD")
			.option("--to <date>", "inclusive end date YYYY-MM-DD");
	addExpenseFilters(
		expenses
			.command("list")
			.description("List expenses using cursor pagination")
	)
		.option(
			"--search <text>",
			"find by date, description, category or account text"
		)
		.addOption(
			new Option("--sort <order>", "sort expenses (default: newest)").choices(
				EXPENSE_SORT_ORDERS
			)
		)
		.option("--limit <number>", "page size from 1 to 100")
		.option("--cursor <cursor>", "opaque cursor from a previous response")
		.addHelpText(
			"after",
			"\nAmount sorting covers the chosen cycle or dates. If there are too many\nexpenses to sort (limit: 500), narrow the cycle or dates.\nAn empty page can still have more matches. Continue with --cursor and the\nsame sort, search, filters, and page size. Edits between pages can shift results."
		)
		.action(async (options, command: Command) => {
			const { runExpenseList } = await import("./read-actions.js");
			await runExpenseList(options, command, runtime);
		});
	addExpenseFilters(
		expenses
			.command("totals")
			.description(
				"Total all expenses matching the structured filters (no text search)"
			)
	).action(async (options, command: Command) => {
		const { runExpenseTotals } = await import("./read-actions.js");
		await runExpenseTotals(options, command, runtime);
	});
	registerExpenseMutationCommands(expenses, runtime);

	const cycles = program.command("cycles").description("Manage expense cycles");
	registerCycleCommands(cycles, runtime);
	cycles
		.command("list")
		.description("List expense cycles")
		.addOption(
			new Option("--status <status>", "show cycles with this status").choices(
				CYCLE_STATUSES
			)
		)
		.option("--date <date>", "use another day (YYYY-MM-DD; requires --status)")
		.addHelpText(
			"after",
			"\nStatus uses today in this computer's timezone unless you pass --date.\nA cycle's start day counts; its end day does not."
		)
		.action(async (options, command: Command) => {
			const { runCycleList } = await import("./read-actions.js");
			await runCycleList(options, command, runtime);
		});
	cycles
		.command("compare")
		.description("Compare actual spending and plans across 2 to 5 cycles")
		.option(
			"--cycle-id <id>",
			"stable cycle ID from cycles list; repeatable",
			collectOption,
			[]
		)
		.addHelpText(
			"after",
			"\nAmounts are displayed in the preferred currency without conversion."
		)
		.action(async (options: { cycleId: string[] }, command: Command) => {
			const { runCycleCompare } = await import("./read-actions.js");
			await runCycleCompare(options, command, runtime);
		});
	cycles
		.command("current")
		.description("Show the cycle containing a local date")
		.option("--date <date>", "date in YYYY-MM-DD")
		.action(async (options: { date?: string }, command: Command) => {
			const { runCycleCurrent } = await import("./read-actions.js");
			await runCycleCurrent(options, command, runtime);
		});

	const categories = program
		.command("categories")
		.description(
			"List, add, edit, hide, restore, and delete expense categories"
		);
	categories
		.command("add")
		.description("Add one category to an existing cycle")
		.requiredOption("--cycle-id <id>", "stable ID of the target cycle")
		.requiredOption("--name <name>", "name of the new category")
		.option("--category-type-id <id>", "stable ID of an existing category type")
		.option("--icon <icon>", "literal category icon")
		.option(
			"--planned-amount <amount>",
			"optional nonnegative budget, up to two decimal places"
		)
		.option(
			"--if-preferred-currency <currency>",
			"require the preferred currency from a reviewed budget preview"
		)
		.option("--idempotency-key <key>", "stable key for this intended commit")
		.option("--dry-run", "validate and preview without saving")
		.action(async (options, command: Command) => {
			const { runCategoryAdd } = await import("./category-actions.js");
			await runCategoryAdd(options, command, runtime);
		});
	categories
		.command("edit")
		.argument("<category-id>", "stable ID of the existing category")
		.description("Edit one category without moving its expenses")
		.option("--name <name>", "new category name")
		.option("--icon <icon>", "new literal category icon")
		.option("--category-type-id <id>", "stable ID of an existing category type")
		.addOption(
			new Option("--clear-category-type", "remove the category type").conflicts(
				"categoryTypeId"
			)
		)
		.option(
			"--planned-amount <amount>",
			"new nonnegative budget, up to two decimal places"
		)
		.addOption(
			new Option("--clear-planned-amount", "remove the budget").conflicts(
				"plannedAmount"
			)
		)
		.option(
			"--if-edit-snapshot <snapshot>",
			"snapshot from the identical dry-run patch"
		)
		.option("--idempotency-key <key>", "stable key for this intended commit")
		.option("--dry-run", "validate and preview without saving")
		.action(async (categoryId: string, options, command: Command) => {
			const { runCategoryEdit } = await import("./category-actions.js");
			await runCategoryEdit(categoryId, options, command, runtime);
		});
	for (const [action, description] of [
		[
			"hide",
			"Hide a category from the Web dashboard category list and CLI expense pickers",
		],
		[
			"restore",
			"Show a hidden category in the Web dashboard category list and CLI expense pickers again",
		],
	] as const) {
		categories
			.command(action)
			.argument("<category-id>", "stable ID from categories list")
			.description(description)
			.option("--dry-run", "validate and preview without saving")
			.option(
				"--if-edit-snapshot <snapshot>",
				"reviewed snapshot from --dry-run"
			)
			.option("--idempotency-key <key>", "stable key for this intended commit")
			.addHelpText(
				"after",
				"\nExisting expenses and plans stay unchanged.\nScripts and agents: review --dry-run, then save with --if-edit-snapshot and --idempotency-key."
			)
			.action(async (categoryId: string, options, command: Command) => {
				const { runCategoryVisibility } = await import("./category-actions.js");
				await runCategoryVisibility(
					categoryId,
					action,
					options,
					command,
					runtime
				);
			});
	}
	categories
		.command("delete")
		.argument("<category-id>", "stable ID from categories list")
		.description(
			"Permanently remove a category and its plan; keep its expenses as uncategorized"
		)
		.option(
			"--dry-run",
			"preview the impact and create a confirmation valid for five minutes"
		)
		.option(
			"--include-expenses",
			"include the exact linked expenses in a dry run"
		)
		.option(
			"--confirmation-token <token>",
			"confirmation from a reviewed dry run"
		)
		.option("--idempotency-key <key>", "stable key for this intended commit")
		.addHelpText(
			"after",
			"\nScripts and agents: review --dry-run, then commit with --confirmation-token and --idempotency-key. Use categories hide to keep categorization and the plan."
		)
		.action(async (categoryId: string, options, command: Command) => {
			const { runCategoryDelete } = await import("./category-delete.js");
			await runCategoryDelete(categoryId, options, command, runtime);
		});
	categories
		.command("list")
		.description("List categories in one cycle")
		.option("--cycle-id <id>", "stable cycle ID")
		.addOption(
			new Option("--cycle <name>", "exact cycle name").conflicts("cycleId")
		)
		.action(async (options, command: Command) => {
			const { runCategoryList } = await import("./read-actions.js");
			await runCategoryList(options, command, runtime);
		});

	const categoryTypes = program
		.command("category-types")
		.description("List, create, edit, and delete reusable category types");
	categoryTypes
		.command("list")
		.description(
			"List category types and usage across all cycles, including hidden categories"
		)
		.action(async (_options, command: Command) => {
			const { runCategoryTypeList } = await import("./read-actions.js");
			await runCategoryTypeList(command, runtime);
		});
	categoryTypes
		.command("add")
		.description("Create a reusable category type without assigning it")
		.requiredOption("--name <name>", "name of the new category type")
		.option("--color <hex>", "color as #RRGGBB (default: #3b82f6)")
		.option("--idempotency-key <key>", "stable key for this intended commit")
		.option("--dry-run", "validate and preview without saving")
		.action(async (options, command: Command) => {
			const { runCategoryTypeAdd } = await import("./category-type-actions.js");
			await runCategoryTypeAdd(options, command, runtime);
		});

	categoryTypes
		.command("edit")
		.argument("<id>", "stable category type ID from category-types list")
		.description(
			"Rename or recolor a category type without changing assignments"
		)
		.option("--name <name>", "new name")
		.option("--color <hex>", "new color as #RRGGBB")
		.option(
			"--if-edit-snapshot <snapshot>",
			"snapshot from the identical dry-run patch"
		)
		.option("--idempotency-key <key>", "stable key for this intended commit")
		.option("--dry-run", "validate and preview without saving")
		.addHelpText(
			"after",
			"\nProvide --name, --color, or both. Non-interactive saves require\n--if-edit-snapshot from the same dry run and an --idempotency-key."
		)
		.action(async (id: string, options, command: Command) => {
			const { runCategoryTypeEdit } = await import(
				"./category-type-actions.js"
			);
			await runCategoryTypeEdit(id, options, command, runtime);
		});

	categoryTypes
		.command("delete")
		.argument("<id>", "stable category type ID from category-types list")
		.description(
			"Permanently remove a category type without deleting categories, expenses, or plans"
		)
		.option(
			"--dry-run",
			"preview the impact and create a confirmation valid for five minutes"
		)
		.option(
			"--include-categories",
			"include the exact linked categories in a dry run"
		)
		.option(
			"--confirmation-token <token>",
			"confirmation from a reviewed dry run"
		)
		.option("--idempotency-key <key>", "stable key for this intended commit")
		.addHelpText(
			"after",
			"\nScripts and agents: review --dry-run, then commit with --confirmation-token and --idempotency-key."
		)
		.action(async (id: string, options, command: Command) => {
			const { runCategoryTypeDelete } = await import(
				"./category-type-delete.js"
			);
			await runCategoryTypeDelete(id, options, command, runtime);
		});

	const tags = program
		.command("tags")
		.description("List and manage expense tags");
	tags
		.command("list")
		.description("List tags and their expense usage")
		.option(
			"--with-usage",
			"include exact all-history counts in JSON, or fail if unavailable"
		)
		.action(async (options, command: Command) => {
			const { runTagList } = await import("./read-actions.js");
			await runTagList(options, command, runtime);
		});
	tags
		.command("add")
		.description("Create a reusable tag without assigning it to an expense")
		.requiredOption("--name <name>", "name of the new tag")
		.option("--idempotency-key <key>", "stable key for this intended commit")
		.option("--dry-run", "validate and preview without saving")
		.action(async (options, command: Command) => {
			const { runTagAdd } = await import("./tag-actions.js");
			await runTagAdd(options, command, runtime);
		});
	tags
		.command("rename <tag-id>")
		.description("Rename a tag without changing its expense links")
		.requiredOption("--name <name>", "new name for the tag")
		.option("--if-edit-snapshot <snapshot>", "reviewed snapshot from --dry-run")
		.option("--idempotency-key <key>", "stable key for this intended commit")
		.option("--dry-run", "validate and preview without saving")
		.action(async (tagId: string, options, command: Command) => {
			const { runTagRename } = await import("./tag-actions.js");
			await runTagRename(tagId, options, command, runtime);
		});
	tags
		.command("delete")
		.description(
			"Permanently delete a tag and detach it without deleting expenses"
		)
		.argument("<tag-id>", "stable ID from tags list")
		.option(
			"--dry-run",
			"preview the impact and create a confirmation valid for five minutes"
		)
		.option(
			"--confirmation-token <token>",
			"confirmation from a reviewed dry run"
		)
		.option("--idempotency-key <key>", "stable key for this intended commit")
		.addHelpText(
			"after",
			"\nScripts and agents: review --dry-run, then commit with --confirmation-token and --idempotency-key."
		)
		.action(async (tagId: string, options, command: Command) => {
			const { runTagDelete } = await import("./tag-delete.js");
			await runTagDelete(tagId, options, command, runtime);
		});

	program
		.command("summary")
		.description("Show an expense-cycle summary")
		.option("--date <date>", "local date for cycle lookup and days remaining")
		.option("--cycle-id <id>", "stable cycle ID")
		.addOption(
			new Option("--cycle <name>", "exact cycle name").conflicts([
				"current",
				"cycleId",
			])
		)
		.addOption(
			new Option(
				"--current",
				"use the cycle containing today's local date"
			).conflicts(["cycle", "cycleId"])
		)
		.action(async (options, command: Command) => {
			const { runSummary } = await import("./read-actions.js");
			await runSummary(options, command, runtime);
		});

	const accounts = program
		.command("accounts")
		.description("Read and manage Spendly accounts");
	accounts
		.command("list")
		.description("List accounts")
		.option("--include-archived", "include archived accounts")
		.action(
			async (options: { includeArchived?: boolean }, command: Command) => {
				const { runAccountList } = await import("./read-actions.js");
				await runAccountList(options, command, runtime);
			}
		);
	accounts
		.command("get")
		.description("Get an account by ID or exact name")
		.argument("[account]", "stable account ID or exact human name")
		.option(
			"--with-source",
			"show the last recorded account change source (falls back to creation)"
		)
		.action(
			async (
				account: string | undefined,
				options: { withSource?: boolean },
				command: Command
			) => {
				const { runAccountGet } = await import("./read-actions.js");
				await runAccountGet(account, options, command, runtime);
			}
		);
	accounts
		.command("transactions")
		.description("List an account's ledger transactions")
		.argument("[account]", "stable account ID or exact human name")
		.option("--limit <number>", "page size from 1 to 100")
		.option("--cursor <cursor>", "opaque cursor from a previous response")
		.option(
			"--with-source",
			"include the recorded action origin for each entry"
		)
		.action(async (account: string | undefined, options, command: Command) => {
			const { runAccountTransactions } = await import("./read-actions.js");
			await runAccountTransactions(account, options, command, runtime);
		});
	registerAccountMutationCommands(accounts, runtime);

	const accountTypes = program
		.command("account-types")
		.description("Browse and manage account types");
	accountTypes
		.command("add")
		.description("Create a standalone account type without creating an account")
		.requiredOption("--name <name>", "name of the new account type")
		.requiredOption(
			"--balance-nature <nature>",
			"asset (money available) or liability (money owed)"
		)
		.option("--idempotency-key <key>", "stable key for this intended commit")
		.option("--dry-run", "validate and preview without saving")
		.action(async (options, command: Command) => {
			const { runAccountTypeAdd } = await import("./account-type-actions.js");
			await runAccountTypeAdd(options, command, runtime);
		});
	accountTypes
		.command("edit")
		.description(
			"Edit a standalone account type without changing its assigned accounts"
		)
		.argument("<id>", "stable account type ID from account-types list")
		.option("--name <name>", "new name")
		.option(
			"--icon <key>",
			"supported account type icon key, such as wallet or vault"
		)
		.option("--color <hex>", "six-digit hex color, such as #14B8A6")
		.option(
			"--balance-nature <nature>",
			"asset or liability; only changes on unused types"
		)
		.option(
			"--if-edit-snapshot <snapshot>",
			"snapshot from a reviewed dry run (required for scripts)"
		)
		.option("--idempotency-key <key>", "stable key for this intended commit")
		.option("--dry-run", "validate and preview without saving")
		.action(async (id: string, options, command: Command) => {
			const { runAccountTypeEdit } = await import("./account-type-actions.js");
			await runAccountTypeEdit(id, options, command, runtime);
		});
	accountTypes
		.command("delete")
		.description("Permanently delete an unused account type")
		.argument("<id>", "stable ID from account-types list --include-archived")
		.option("--dry-run", "check usage and preview deletion without deleting")
		.option("--confirmation-token <token>", "token from a reviewed dry run")
		.option("--idempotency-key <key>", "stable key for this intended commit")
		.addHelpText(
			"after",
			"\nScripts and agents: review --dry-run, then commit with --confirmation-token and --idempotency-key. Use account-types archive to retire an in-use type without changing existing assignments."
		)
		.action(async (id: string, options, command: Command) => {
			const { runAccountTypeDelete } = await import("./account-type-delete.js");
			await runAccountTypeDelete(id, options, command, runtime);
		});
	for (const verb of ["archive", "reactivate"] as const) {
		accountTypes
			.command(verb)
			.description(
				verb === "archive"
					? "Retire a type from new assignments; existing accounts keep this type"
					: "Make an archived account type available for new assignments"
			)
			.argument("<id>", "stable ID from account-types list --include-archived")
			.option(
				"--if-lifecycle-snapshot <snapshot>",
				"snapshot from a reviewed dry run (required for scripts)"
			)
			.option("--idempotency-key <key>", "stable key for this intended commit")
			.option("--dry-run", "validate and preview without saving")
			.action(async (id: string, options, command: Command) => {
				const { runAccountTypeLifecycle } = await import(
					"./account-type-lifecycle.js"
				);
				await runAccountTypeLifecycle(verb, id, options, command, runtime);
			});
	}
	accountTypes
		.command("list")
		.description("List account types")
		.option("--include-archived", "include archived account types")
		.action(
			async (options: { includeArchived?: boolean }, command: Command) => {
				const { runAccountTypeList } = await import("./read-actions.js");
				await runAccountTypeList(options, command, runtime);
			}
		);
};
