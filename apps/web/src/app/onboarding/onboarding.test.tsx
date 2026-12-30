// @vitest-environment jsdom
import {
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type FunctionReference, getFunctionName } from "convex/server";
import { useCallback } from "react";
import type { DateRange } from "react-day-picker";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountOnboardingNudge } from "../../components/account-onboarding-nudge";
import { OnboardingResumeCard } from "../../components/onboarding-resume-card";
import {
	OnboardingShell,
	OnboardingStepControls,
} from "../../components/onboarding-shell";
import AccountsPage from "./accounts/page";
import CyclePage from "./cycle/page";
import StartPage from "./start/page";

const PLANNING_PATH = /Plan & track/;
const EURO_OPTION = /Euro/;
const FREE_PATH = /Start tracking freely/;
const OPTIONAL_ACCOUNT_MESSAGE = /add an account whenever/;

const state = vi.hoisted(() => ({
	begin: vi.fn(),
	complete: vi.fn(),
	createAccount: vi.fn(),
	createType: vi.fn(),
	dismiss: vi.fn(),
	onboarding: undefined as unknown,
	pathname: "/onboarding/start",
	report: vi.fn(),
	router: { push: vi.fn(), replace: vi.fn() },
	saveCycle: vi.fn(),
	search: new URLSearchParams(),
	toastError: vi.fn(),
	types: [] as unknown[],
}));
vi.mock("next/navigation", () => ({
	usePathname: () => state.pathname,
	useRouter: () => state.router,
	useSearchParams: () => state.search,
}));
vi.mock("convex/react", () => ({
	useMutation: (reference: FunctionReference<"mutation">) => {
		const name = getFunctionName(reference);
		if (name === "users:beginOnboarding") {
			return state.begin;
		}
		if (name === "cycles:saveOnboardingCycle") {
			return state.saveCycle;
		}
		if (name === "accounts:createOnboardingAccount") {
			return state.createAccount;
		}
		if (name === "accountTypes:create") {
			return state.createType;
		}
		if (name === "users:dismissAccountsOnboarding") {
			return state.dismiss;
		}
		return state.complete;
	},
	useQuery: (reference: FunctionReference<"query">) =>
		getFunctionName(reference) === "accountTypes:list"
			? state.types
			: state.onboarding,
}));
// Its own tests cover asking; these cover setup.
vi.mock("@/components/analytics-question", () => ({
	AnalyticsQuestion: () => null,
}));
vi.mock("@/lib/report-error", () => ({ reportError: state.report }));
vi.mock("sonner", () => ({ toast: { error: state.toastError } }));
// Isolate range validation; calendar behavior is tested separately.
vi.mock("@/components/ui/date-picker", () => ({
	DatePickerWithRange: ({
		date,
		onDateChange,
	}: {
		date?: DateRange;
		onDateChange: (date?: DateRange) => void;
	}) => {
		const changeStart = useCallback(
			(event: React.ChangeEvent<HTMLInputElement>) =>
				onDateChange({
					from: event.target.value
						? new Date(`${event.target.value}T00:00:00`)
						: undefined,
					to: date?.to,
				}),
			[onDateChange, date?.to]
		);
		const changeEnd = useCallback(
			(event: React.ChangeEvent<HTMLInputElement>) =>
				onDateChange({
					from: date?.from,
					to: event.target.value
						? new Date(`${event.target.value}T00:00:00`)
						: undefined,
				}),
			[onDateChange, date?.from]
		);
		return (
			<div>
				<input
					aria-label="Start date"
					onChange={changeStart}
					type="date"
					value={date?.from?.toISOString().slice(0, 10) ?? ""}
				/>
				<input
					aria-label="End date"
					onChange={changeEnd}
					type="date"
					value={date?.to?.toISOString().slice(0, 10) ?? ""}
				/>
			</div>
		);
	},
}));

const cycle = {
	_id: "cycle",
	endDate: "2026-10-01",
	name: "My cycle",
	startDate: "2026-09-01",
};
const cash = { _id: "cash", balanceNature: "asset", name: "Cash" };

beforeEach(() => {
	vi.resetAllMocks();
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(new Date("2026-09-15T12:00:00Z"));
	state.pathname = "/onboarding/start";
	state.search = new URLSearchParams();
	state.onboarding = { currency: "USD", cycle, path: "free", step: "account" };
	state.types = [
		cash,
		{ _id: "credit", balanceNature: "liability", name: "Credit" },
	];
	state.begin.mockResolvedValue(undefined);
	state.saveCycle.mockResolvedValue("cycle");
	state.createAccount.mockResolvedValue("account");
	state.createType.mockImplementation(
		(input: { name: string; balanceNature: string }) => {
			const type = { ...input, _id: "new-type" };
			state.types = [...state.types, type];
			return Promise.resolve(type);
		}
	);
	state.complete.mockResolvedValue(undefined);
	state.dismiss.mockResolvedValue(undefined);
});
afterEach(() => {
	vi.useRealTimers();
});

describe("setup choice", () => {
	it("saves the free tracking default and its currency", async () => {
		state.onboarding = undefined;
		render(<StartPage />);
		await userEvent
			.setup()
			.click(screen.getByRole("button", { name: "Save and continue" }));
		expect(state.begin).toHaveBeenCalledWith({ currency: "USD", path: "free" });
		expect(state.router.push).toHaveBeenCalledWith(
			"/onboarding/cycle?mode=free"
		);
	});

	it("restores a supported saved currency and lets the user change both choices", async () => {
		state.onboarding = { currency: "INR", path: "plan" };
		const user = userEvent.setup();
		render(<StartPage />);
		expect(screen.getByRole("button", { name: PLANNING_PATH })).toHaveAttribute(
			"aria-pressed",
			"true"
		);
		const currency = screen.getByRole("combobox", { name: "Primary currency" });
		expect(currency).toHaveAccessibleDescription(
			"Choose the currency you use for everyday spending and budgeting. You can change it later, but Spendly won’t convert any amounts."
		);
		await user.click(currency);
		await user.click(screen.getByRole("option", { name: EURO_OPTION }));
		await user.click(screen.getByRole("button", { name: FREE_PATH }));
		await user.click(screen.getByRole("button", { name: "Save and continue" }));
		expect(state.begin).toHaveBeenCalledWith({ currency: "EUR", path: "free" });
	});

	it("retains selections after a save failure and falls back from unsupported saved currency", async () => {
		state.onboarding = { currency: "XYZ", path: null };
		state.begin.mockRejectedValue(new Error("offline"));
		const user = userEvent.setup();
		render(<StartPage />);
		await user.click(screen.getByRole("button", { name: PLANNING_PATH }));
		await user.click(screen.getByRole("button", { name: "Save and continue" }));
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"selections are still here"
		);
		expect(state.begin).toHaveBeenCalledWith({ currency: "USD", path: "plan" });
		expect(
			screen.getByRole("button", { name: "Save and continue" })
		).toBeEnabled();
		expect(state.router.push).not.toHaveBeenCalled();
	});
});

describe("onboarding cycle", () => {
	beforeEach(() => {
		state.pathname = "/onboarding/cycle";
	});

	it.each(["free", "plan"])(
		"saves a named period and advances the %s path",
		async (path) => {
			state.onboarding = { cycle: null, path };
			state.search = new URLSearchParams({ mode: path });
			const user = userEvent.setup();
			render(<CyclePage />);
			await user.clear(screen.getByLabelText("Cycle name"));
			await user.type(screen.getByLabelText("Cycle name"), "  September  ");
			fireEvent.submit(
				screen.getByLabelText("Cycle name").closest("form") ??
					screen.getByLabelText("Cycle name")
			);
			await waitFor(() =>
				expect(state.saveCycle).toHaveBeenCalledWith({
					cycleId: undefined,
					endDate: "2026-10-01",
					name: "September",
					startDate: "2026-09-01",
				})
			);
			expect(state.router.push).toHaveBeenCalledWith(
				`/onboarding/${path === "plan" ? "categories" : "accounts"}?cycleId=cycle`
			);
		}
	);

	it("switches presets and preserves a manually named custom cycle", async () => {
		state.onboarding = undefined;
		const user = userEvent.setup();
		render(<CyclePage />);
		await user.click(screen.getByRole("button", { name: "Pay period" }));
		expect(screen.getByLabelText("Cycle name")).toHaveValue("Sep 15 – Sep 28");
		await user.click(screen.getByRole("button", { name: "Custom" }));
		await user.clear(screen.getByLabelText("Cycle name"));
		await user.type(screen.getByLabelText("Cycle name"), "Trip");
		fireEvent.change(screen.getByLabelText("End date"), {
			target: { value: "2026-10-10" },
		});
		expect(screen.getByLabelText("Cycle name")).toHaveValue("Trip");
		await user.click(screen.getByRole("button", { name: "Monthly" }));
		expect(screen.getByLabelText("Cycle name")).toHaveValue("September 2026");
	});

	it.each(["", "2026-09-01", "2026-08-31"])(
		"rejects an absent, equal, or backwards end date %s",
		(endDate) => {
			render(<CyclePage />);
			fireEvent.change(screen.getByLabelText("End date"), {
				target: { value: endDate },
			});
			fireEvent.submit(
				screen.getByLabelText("Cycle name").closest("form") ??
					screen.getByLabelText("Cycle name")
			);
			expect(screen.getByRole("alert")).toHaveTextContent("end date after it");
			expect(state.saveCycle).not.toHaveBeenCalled();
		}
	);

	it("requires a name and keeps the current cycle visible after a save conflict", async () => {
		state.saveCycle.mockRejectedValue(new Error("overlap"));
		const user = userEvent.setup();
		render(<CyclePage />);
		await user.clear(screen.getByLabelText("Cycle name"));
		fireEvent.submit(
			screen.getByLabelText("Cycle name").closest("form") ??
				screen.getByLabelText("Cycle name")
		);
		expect(screen.getByText("Give this cycle a name.")).toBeVisible();
		expect(screen.getByLabelText("Cycle name")).toHaveFocus();
		await user.type(screen.getByLabelText("Cycle name"), "Revised cycle");
		fireEvent.submit(
			screen.getByLabelText("Cycle name").closest("form") ??
				screen.getByLabelText("Cycle name")
		);
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"dates do not overlap"
		);
		expect(screen.getByLabelText("Cycle name")).toHaveValue("Revised cycle");
	});

	it("rejects a foreign setup cycle ID and restores only the authenticated cycle", () => {
		state.search = new URLSearchParams({ cycleId: "foreign", mode: "free" });
		render(<CyclePage />);
		expect(state.router.replace).toHaveBeenCalledWith(
			"/onboarding/cycle?mode=free&cycleId=cycle"
		);
		expect(screen.getByLabelText("Cycle name")).toHaveValue("My cycle");
		expect(screen.getByRole("alert")).toHaveTextContent(
			"loaded your own cycle"
		);
	});
});

describe("optional first account", () => {
	beforeEach(() => {
		state.pathname = "/onboarding/accounts";
	});

	it("creates a trimmed account with its opening balance and shows the next actions", async () => {
		const user = userEvent.setup();
		render(<AccountsPage />);
		await user.type(screen.getByLabelText("Account name"), "  Everyday  ");
		fireEvent.change(screen.getByLabelText("Opening balance"), {
			target: { value: "123.45" },
		});
		await user.click(
			screen.getByRole("button", { name: "Create account and finish" })
		);
		expect(state.createAccount).toHaveBeenCalledWith({
			accountTypeId: "cash",
			name: "Everyday",
			openingBalance: 123.45,
		});
		expect(
			await screen.findByRole("heading", {
				name: "Spendly is ready for your first expense.",
			})
		).toBeVisible();
		expect(
			screen.getByRole("link", { name: "Add your first expense" })
		).toHaveAttribute("href", "/expenses/new");
	});

	it.each([false, true])(
		"allows skipping the optional account and handles failure=%s",
		async (failure) => {
			if (failure) {
				state.complete.mockRejectedValue(new Error("offline"));
			}
			render(<AccountsPage />);
			await userEvent
				.setup()
				.click(screen.getByRole("button", { name: "Skip account setup" }));
			expect(state.complete).toHaveBeenCalledWith({ accountStatus: "skipped" });
			if (failure) {
				expect(await screen.findByRole("alert")).toHaveTextContent(
					"couldn't skip"
				);
			} else {
				expect(screen.getByText(OPTIONAL_ACCOUNT_MESSAGE)).toBeVisible();
			}
		}
	);

	it("validates account name and missing types before making a mutation", async () => {
		state.types = [];
		render(<AccountsPage />);
		await userEvent
			.setup()
			.click(screen.getByRole("button", { name: "Create account and finish" }));
		expect(screen.getByText("Enter an account name.")).toBeVisible();
		expect(screen.getByLabelText("Account name")).toHaveFocus();
		fireEvent.change(screen.getByLabelText("Account name"), {
			target: { value: "Valid name" },
		});
		await userEvent
			.setup()
			.click(screen.getByRole("button", { name: "Create account and finish" }));
		expect(screen.getByText("Choose an account type.")).toBeVisible();
		expect(state.createAccount).not.toHaveBeenCalled();
	});

	it("retains account entries when creation fails", async () => {
		state.createAccount.mockRejectedValue(new Error("offline"));
		const user = userEvent.setup();
		render(<AccountsPage />);
		await user.type(screen.getByLabelText("Account name"), "Saved input");
		await user.click(
			screen.getByRole("button", { name: "Create account and finish" })
		);
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"entries are still here"
		);
		expect(screen.getByLabelText("Account name")).toHaveValue("Saved input");
		expect(
			screen.getByRole("button", { name: "Create account and finish" })
		).toBeEnabled();
	});

	it("takes what is owed on a first credit card without a minus", async () => {
		const user = userEvent.setup();
		render(<AccountsPage />);
		await user.type(screen.getByLabelText("Account name"), "Visa");
		await user.click(screen.getByRole("combobox", { name: "Account type" }));
		await user.click(screen.getByRole("option", { name: "Credit" }));
		await user.type(screen.getByLabelText("Amount owed"), "64.20");
		expect(
			screen.getByText("Shows as -$64.20 in your accounts.")
		).toBeVisible();
		await user.click(
			screen.getByRole("button", { name: "Create account and finish" })
		);
		expect(state.createAccount).toHaveBeenCalledWith(
			expect.objectContaining({ name: "Visa", openingBalance: -64.2 })
		);
	});

	it.each([false, true])(
		"creates a custom liability type and handles failure=%s",
		async (failure) => {
			if (failure) {
				state.createType.mockRejectedValue(new Error("duplicate"));
			}
			const user = userEvent.setup();
			render(<AccountsPage />);
			await user.click(screen.getByRole("combobox", { name: "Account type" }));
			await user.click(
				screen.getByRole("option", { name: "Add account type" })
			);
			const dialog = screen.getByRole("dialog");
			await user.click(
				within(dialog).getByRole("button", {
					name: "Add account type",
				})
			);
			expect(within(dialog).getByRole("alert")).toHaveTextContent(
				"Enter a name"
			);
			await user.type(
				within(dialog).getByLabelText("Account type name"),
				"Loan"
			);
			await user.click(
				within(dialog).getByRole("combobox", { name: "Balance treatment" })
			);
			await user.click(screen.getByRole("option", { name: "Money owed" }));
			await user.click(
				within(dialog).getByRole("button", {
					name: "Add account type",
				})
			);
			expect(state.createType).toHaveBeenCalledWith({
				balanceNature: "liability",
				name: "Loan",
			});
			if (failure) {
				expect(await screen.findByRole("alert")).toHaveTextContent(
					"different name"
				);
				await user.keyboard("{Escape}");
			} else {
				await waitFor(() =>
					expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
				);
				expect(
					screen.getByRole("combobox", { name: "Account type" })
				).toHaveTextContent("Loan");
			}
		}
	);

	it("does not restart account setup after completion", () => {
		state.onboarding = {
			currency: "USD",
			cycle,
			path: "free",
			step: "complete",
		};
		render(<AccountsPage />);
		expect(state.router.replace).toHaveBeenCalledWith("/dashboard");
	});
});

describe("setup progress and reminders", () => {
	it.each([
		{
			back: null,
			cycle: null,
			label: "Step 1 of 3",
			path: null,
			pathname: "/onboarding/start",
		},
		{
			back: "/onboarding/start",
			cycle: null,
			label: "Step 2 of 3",
			path: "free",
			pathname: "/onboarding/cycle",
		},
		{
			back: "/onboarding/cycle?mode=plan&cycleId=cycle",
			cycle,
			label: "Step 3 of 4",
			path: "plan",
			pathname: "/onboarding/categories",
		},
		{
			back: "/onboarding/cycle?mode=plan",
			cycle: null,
			label: "Step 3 of 4",
			path: "plan",
			pathname: "/onboarding/categories",
		},
		{
			back: "/onboarding/cycle?mode=free&cycleId=cycle",
			cycle,
			label: "Step 3 of 3",
			path: "free",
			pathname: "/onboarding/accounts",
		},
		{
			back: "/onboarding/categories?cycleId=cycle",
			cycle,
			label: "Step 4 of 4",
			path: "plan",
			pathname: "/onboarding/accounts",
		},
		{
			back: "/onboarding/categories",
			cycle: null,
			label: "Step 4 of 4",
			path: "plan",
			pathname: "/onboarding/accounts",
		},
	])(
		"shows the right progress and back destination for $pathname %#",
		({ pathname, path, cycle: setupCycle, label, back }) => {
			state.pathname = pathname;
			state.onboarding = { cycle: setupCycle, path };
			render(
				<OnboardingShell>
					<OnboardingStepControls>
						<button type="button">Continue</button>
					</OnboardingStepControls>
				</OnboardingShell>
			);
			expect(
				screen.getByRole("progressbar", { name: label })
			).toBeInTheDocument();
			if (back) {
				expect(screen.getByRole("link", { name: "Back" })).toHaveAttribute(
					"href",
					back
				);
			} else {
				expect(
					screen.queryByRole("link", { name: "Back" })
				).not.toBeInTheDocument();
			}
		}
	);

	it.each([
		undefined,
		{ cycle: null },
		{ cycle, path: null },
		{ cycle, path: "free", step: "complete" },
	])("does not nag users whose setup is not resumable %#", (onboarding) => {
		state.onboarding = onboarding;
		const { container } = render(<OnboardingResumeCard />);
		expect(container).toBeEmptyDOMElement();
	});

	it.each(["categories", "account"])(
		"resumes the unfinished %s setup stage",
		(step) => {
			state.onboarding = { cycle, path: "plan", step };
			render(<OnboardingResumeCard />);
			expect(
				screen.getByRole("link", { name: "Resume setup" })
			).toHaveAttribute(
				"href",
				`/onboarding/${step === "account" ? "accounts" : step}?cycleId=cycle`
			);
		}
	);

	it.each([false, true])(
		"dismisses an optional account reminder with retry on failure=%s",
		async (failure) => {
			if (failure) {
				state.dismiss.mockRejectedValue(new Error("offline"));
			}
			render(<AccountOnboardingNudge />);
			expect(screen.getByRole("link", { name: "Add account" })).toHaveAttribute(
				"href",
				"/accounts/new"
			);
			await userEvent
				.setup()
				.click(screen.getByRole("button", { name: "Not now" }));
			expect(state.dismiss).toHaveBeenCalledWith({});
			if (failure) {
				expect(state.toastError).toHaveBeenCalled();
				expect(screen.getByRole("button", { name: "Not now" })).toBeEnabled();
			} else {
				expect(screen.getByRole("button", { name: "Not now" })).toBeDisabled();
			}
		}
	);
});
