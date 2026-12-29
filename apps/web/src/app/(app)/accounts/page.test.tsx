// @vitest-environment jsdom

import type { Id } from "@spendly/backend/convex/_generated/dataModel";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getFunctionName } from "convex/server";
import { NuqsTestingAdapter, type UrlUpdateEvent } from "nuqs/adapters/testing";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ResolvedAccount } from "@/lib/accounts";
import AccountsIndex from "./page";

const mocks = vi.hoisted(() => ({
	mutate: vi.fn(),
	pathname: "/accounts",
	push: vi.fn(),
	query: vi.fn(),
	search: "",
	url: vi.fn(),
}));
vi.mock("convex/react", () => ({
	useMutation: () => mocks.mutate,
	useQuery: (...args: unknown[]) => mocks.query(...args),
}));
vi.mock("next/navigation", () => ({
	usePathname: () => mocks.pathname,
	useRouter: () => ({ push: mocks.push }),
	useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock("@/lib/report-error", () => ({ reportError: vi.fn() }));

const OPEN_BUTTON = /^Open /;
const checking: ResolvedAccount = {
	_creationTime: 1,
	_id: "checking" as Id<"accounts">,
	accountTypeBalanceNature: "asset",
	accountTypeColor: "#14B8A6",
	accountTypeIcon: "landmark",
	accountTypeId: "type-bank" as Id<"account_types">,
	accountTypeName: "Bank",
	createdAt: 1,
	currentBalance: 100,
	isArchived: false,
	name: "Checking",
	startingBalance: 50,
	userId: "user-1" as Id<"users">,
};
const credit: ResolvedAccount = {
	...checking,
	_id: "credit" as Id<"accounts">,
	accountTypeBalanceNature: "liability",
	accountTypeColor: null,
	accountTypeIcon: null,
	currentBalance: -20,
	lastModifiedSource: "web",
	name: "Credit card",
	revision: 2,
};
const wallet: ResolvedAccount = {
	...checking,
	_id: "wallet" as Id<"accounts">,
	currentBalance: 30,
	name: "Wallet",
};
const archived: ResolvedAccount = {
	...checking,
	_id: "old" as Id<"accounts">,
	currentBalance: 500,
	isArchived: true,
	name: "Old cash",
};

function AccountsPage() {
	return (
		<NuqsTestingAdapter
			hasMemory
			onUrlUpdate={onUrlUpdate}
			searchParams={mocks.search}
		>
			<AccountsIndex />
		</NuqsTestingAdapter>
	);
}
function onUrlUpdate(event: UrlUpdateEvent) {
	mocks.url(event.queryString);
}
const queryValues = (
	accounts: ResolvedAccount[],
	user: { currency?: string; defaultAccountId?: string } | undefined,
	/** Left out while they load. */
	types?: { _id: string; isArchived?: boolean; name?: string }[]
) => {
	mocks.query.mockImplementation(
		(reference: Parameters<typeof getFunctionName>[0]) =>
			({
				"accounts:list": accounts,
				"accountTypes:list": types,
				"users:get": user,
			})[getFunctionName(reference)]
	);
};

beforeEach(() => {
	vi.clearAllMocks();
	mocks.search = "";
	queryValues([checking, credit, wallet, archived], {
		defaultAccountId: checking._id,
	});
});

const names = () =>
	screen
		.queryAllByRole("button", { name: OPEN_BUTTON })
		.map((button) => button.getAttribute("aria-label") ?? button.textContent);
const total = () => screen.getAllByRole("row").at(-1);

describe("AccountsPage", () => {
	it("waits for both account data and user settings before exposing balances", () => {
		mocks.query.mockReturnValue(undefined);
		const { rerender } = render(<AccountsPage />);
		expect(screen.queryByRole("table")).not.toBeInTheDocument();
		queryValues([checking], undefined);
		rerender(<AccountsPage />);
		expect(screen.queryByRole("table")).not.toBeInTheDocument();
		expect(screen.queryByText("No accounts yet")).not.toBeInTheDocument();
	});

	it("lists active accounts first and totals them without archived balances", async () => {
		const user = userEvent.setup();
		render(<AccountsPage />);
		expect(names()).toEqual([
			"Open Checking",
			"Open Credit card",
			"Open Wallet",
		]);
		expect(total()).toHaveTextContent("3 accounts$110.00");
		const row = (name: string) => screen.getByText(name).closest("tr");
		expect(row("Checking")).toHaveTextContent("Default");
		expect(row("Wallet")).not.toHaveTextContent("Default");
		expect(row("Credit card")).toHaveTextContent("Money owed");
		expect(row("Credit card")).toHaveTextContent("-$20.00");
		expect(
			screen.getByRole("columnheader", { name: "Account" })
		).toHaveAttribute("aria-sort", "ascending");

		await user.click(screen.getByRole("radio", { name: "Archived 1" }));
		expect(names()).toEqual(["Open Old cash"]);
		expect(row("Old cash")).toHaveTextContent("Archived");
		expect(total()).toHaveTextContent("1 account$500.00");
		await user.click(screen.getByText("Old cash"));
		expect(mocks.push).toHaveBeenCalledWith("/accounts/old");

		await user.click(screen.getByRole("radio", { name: "All 4" }));
		expect(total()).toHaveTextContent("4 accounts$610.00");
	});

	it("tells active, default and archived accounts apart in their own column", async () => {
		const user = userEvent.setup();
		render(<AccountsPage />);
		await user.click(screen.getByRole("radio", { name: "All 4" }));
		const statuses = () =>
			screen
				.getAllByRole("row")
				.slice(1, -1)
				.map((row) => within(row).getAllByRole("cell"))
				.map((cells) => [cells[1].textContent, cells[3].textContent]);
		expect(statuses()).toEqual([
			["Checking", "Default"],
			["Credit card", "Active"],
			["Old cash", "Archived"],
			["Wallet", "Active"],
		]);
		await user.click(screen.getByRole("button", { name: "Status" }));
		await user.click(
			screen.getByRole("menuitemradio", { name: "Archived first" })
		);
		expect(statuses().map(([name]) => name)).toEqual([
			"Old cash",
			"Credit card",
			"Wallet",
			"Checking",
		]);
	});

	it("marks accounts whose type is archived, apart from archived accounts", async () => {
		const user = userEvent.setup();
		const loan = {
			...credit,
			accountTypeId: "type-loan" as Id<"account_types">,
			accountTypeName: "Loan",
		};
		const types = [
			{ _id: "type-bank", isArchived: false },
			{ _id: "type-loan", isArchived: true },
		];
		queryValues([checking, loan, archived], {});
		const { rerender } = render(<AccountsPage />);
		await user.click(screen.getByRole("radio", { name: "All 3" }));
		const typeCells = () =>
			screen
				.getAllByRole("row")
				.slice(1, -1)
				.map((row) => within(row).getAllByRole("cell")[2].textContent);
		// The list does not wait for the types.
		expect(typeCells()).toEqual(["Bank", "LoanMoney owed", "Bank"]);
		queryValues([checking, loan, archived], {}, types);
		rerender(<AccountsPage />);
		expect(typeCells()).toEqual(["Bank", "LoanArchivedMoney owed", "Bank"]);
	});

	it("opens on one type from a link, with archived accounts, and can change it", async () => {
		const user = userEvent.setup();
		const loan = {
			...credit,
			accountTypeId: "type-loan" as Id<"account_types">,
			accountTypeName: "Loan",
		};
		mocks.search = "?type=type-bank&status=all";
		queryValues([checking, loan, archived], {}, [
			{ _id: "type-bank", name: "Bank" },
			{ _id: "type-loan", isArchived: true, name: "Loan" },
		]);
		render(<AccountsPage />);
		expect(names()).toEqual(["Open Checking", "Open Old cash"]);
		expect(screen.getByRole("radio", { name: "All 2" })).toBeChecked();
		const type = screen.getByRole("combobox", { name: "Type" });
		expect(type).toHaveTextContent("Bank");

		await user.click(type);
		await user.click(screen.getByRole("option", { name: "Loan" }));
		expect(names()).toEqual(["Open Credit card"]);
		expect(mocks.url).toHaveBeenLastCalledWith("?type=type-loan&status=all");
		await user.click(screen.getByRole("radio", { name: "Archived 0" }));
		expect(screen.getByText("No matching accounts")).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Clear filters" }));
		expect(names()).toEqual(["Open Old cash"]);
		expect(mocks.url).toHaveBeenLastCalledWith("?status=archived");
	});

	it("searches by name or type, sorts by balance and can clear the search", async () => {
		const user = userEvent.setup();
		render(<AccountsPage />);
		const search = screen.getByPlaceholderText("Search accounts...");
		await user.type(search, " WALLET ");
		expect(names()).toEqual(["Open Wallet"]);
		await user.clear(search);
		await user.type(search, "bank");
		expect(names()).toHaveLength(3);
		await user.click(screen.getByRole("button", { name: "Balance" }));
		await user.click(
			screen.getByRole("menuitemradio", { name: "Lowest balance" })
		);
		expect(names()[0]).toBe("Open Credit card");
		await user.type(search, "x");
		expect(screen.getByText("No matching accounts")).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Clear filters" }));
		expect(names()).toHaveLength(3);
	});

	it("uses the preferred currency and a list on phones", async () => {
		vi.stubGlobal("innerWidth", 390);
		try {
			queryValues([credit, archived], {
				currency: "INR",
				defaultAccountId: credit._id,
			});
			render(<AccountsPage />);
			expect(screen.queryByRole("table")).not.toBeInTheDocument();
			const [item] = screen.getAllByRole("listitem");
			expect(item).toHaveTextContent("Bank · Money owed");
			expect(item).toHaveTextContent("-₹20.00");
			expect(item).toHaveTextContent("Default");
			await userEvent.setup().click(screen.getByText("Credit card"));
			expect(mocks.push).toHaveBeenCalledWith("/accounts/credit");
		} finally {
			vi.stubGlobal("innerWidth", 1024);
		}
	});

	it("says so when every account is archived", () => {
		queryValues([archived], {});
		render(<AccountsPage />);
		expect(screen.getByText("No active accounts")).toBeVisible();
		expect(
			screen.getByRole("radio", { name: "Archived 1" })
		).toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: "Clear filters" })
		).not.toBeInTheDocument();
	});

	it("offers an actionable empty state and links to the dashboard and a new account", () => {
		queryValues([], { currency: "INR" });
		render(<AccountsPage />);
		expect(screen.getByText("No accounts yet")).toBeVisible();
		for (const name of ["Create your first account", "Add account"]) {
			expect(screen.getByRole("link", { name })).toHaveAttribute(
				"href",
				"/accounts/new"
			);
		}
		expect(
			screen.getByRole("link", { name: "Back to dashboard" })
		).toHaveAttribute("href", "/dashboard");
	});
});
