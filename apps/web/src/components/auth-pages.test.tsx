// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { format } from "date-fns";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SignInPage from "@/app/(auth)/sign-in/[[...rest]]/page";
import SignUpPage from "@/app/(auth)/sign-up/[[...rest]]/page";
import { FocusField } from "@/components/auth-form";
import { AuthShowcase } from "@/components/auth-showcase";
import { AuthStory, AuthTables } from "@/components/auth-story";

const clerk = vi.hoisted(() => ({
	status: "ready" as "error" | "loading" | "ready",
}));

vi.mock("@clerk/nextjs", () => {
	const showWhen =
		(status: typeof clerk.status) =>
		({ children }: { children: ReactNode }) =>
			clerk.status === status ? children : null;
	return {
		ClerkFailed: showWhen("error"),
		ClerkLoaded: showWhen("ready"),
		ClerkLoading: showWhen("loading"),
		SignIn: () => <h1>Sign-in form</h1>,
		SignUp: () => <h1>Sign-up form</h1>,
		useAuth: () => ({ isLoaded: true, isSignedIn: false }),
	};
});
vi.mock("next/navigation", () => ({
	usePathname: () => "/sign-up",
	useRouter: () => ({ push: vi.fn() }),
}));

const STEPS = [
	"Create a cycle",
	"Add categories",
	"Add expenses",
	"See where it goes",
];

const pages = [
	{ form: "Sign-in form", name: "sign-in", Page: SignInPage },
	{ form: "Sign-up form", name: "sign-up", Page: SignUpPage },
];

describe("sign-in and sign-up pages", () => {
	beforeEach(() => {
		vi.stubGlobal("matchMedia", () => ({
			addEventListener: vi.fn(),
			matches: false,
			removeEventListener: vi.fn(),
		}));
		clerk.status = "ready";
	});
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it.each(pages)("shows the $name form and a way home", ({ form, Page }) => {
		render(<Page />);
		expect(screen.getByRole("heading", { name: form })).toBeVisible();
		expect(screen.getByRole("link", { name: "Spendly home" })).toHaveAttribute(
			"href",
			"/"
		);
		expect(screen.queryByRole("status")).not.toBeInTheDocument();
		expect(screen.queryByRole("alert")).not.toBeInTheDocument();
	});

	it.each(pages)("says so while the $name form loads", ({ form, Page }) => {
		clerk.status = "loading";
		render(<Page />);
		expect(screen.getByRole("status")).toHaveTextContent("Loading…");
		expect(screen.queryByText(form)).not.toBeInTheDocument();
	});

	it.each(pages)(
		"offers to try again when the $name form can't load",
		async ({ form, Page }) => {
			const reload = vi.fn();
			vi.stubGlobal("location", { ...window.location, reload });
			clerk.status = "error";
			render(<Page />);
			expect(screen.getByRole("alert")).toHaveTextContent(
				"Couldn’t load this page"
			);
			expect(screen.queryByText(form)).not.toBeInTheDocument();
			await userEvent.click(screen.getByRole("button", { name: "Try again" }));
			expect(reload).toHaveBeenCalledOnce();
		}
	);

	it.each([
		{ expected: "the email box", hasKeyboard: true },
		{ expected: "nothing", hasKeyboard: false },
	])(
		"puts the cursor in $expected when a keyboard is $hasKeyboard",
		async ({ hasKeyboard }) => {
			vi.stubGlobal("matchMedia", () => ({
				addEventListener: vi.fn(),
				matches: hasKeyboard,
				removeEventListener: vi.fn(),
			}));
			render(<FocusField selector="input[name=identifier]" />);
			// Clerk adds its form later.
			render(<input aria-label="Email address" name="identifier" />);
			const email = screen.getByLabelText("Email address");
			if (hasKeyboard) {
				await waitFor(() => expect(email).toHaveFocus());
			} else {
				await Promise.resolve();
				expect(email).not.toHaveFocus();
			}
		}
	);

	it("links to the terms and privacy policy before signing up", () => {
		render(<SignUpPage />);
		expect(screen.getByRole("link", { name: "Terms" })).toHaveAttribute(
			"href",
			"/terms"
		);
		expect(
			screen.getByRole("link", { name: "Privacy Policy" })
		).toHaveAttribute("href", "/privacy");
	});
});

describe("how Spendly works, beside the form", () => {
	beforeEach(() => {
		vi.stubGlobal(
			"ResizeObserver",
			class {
				disconnect = vi.fn();
				observe = vi.fn();
				unobserve = vi.fn();
			}
		);
	});
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	// React listens for the prefixed name where AnimationEvent is missing.
	const finishLine = () =>
		fireEvent(
			screen.getByTestId("step-clock"),
			new Event("webkitAnimationEnd", { bubbles: true })
		);
	const showStep = (name: string) =>
		userEvent.click(screen.getByRole("button", { name }));
	const expectCurrentStep = (name: string) =>
		expect(screen.getByRole("button", { current: "step" })).toHaveTextContent(
			name
		);

	it("goes through every step, then starts again", () => {
		render(<AuthStory />);
		for (const step of [...STEPS, STEPS[0]]) {
			expectCurrentStep(step);
			finishLine();
		}
	});

	it("fills in the app's own forms", async () => {
		render(<AuthStory />);
		expect(screen.getByLabelText("Cycle name")).toHaveValue(
			format(new Date(), "MMMM yyyy")
		);
		await showStep("Add categories");
		expect(screen.getByLabelText("Name")).toHaveValue("Groceries");
		await showStep("Add expenses");
		expect(screen.getByLabelText("Amount")).toHaveValue("86.25");
		expect(screen.getByLabelText("Category")).toHaveTextContent("Groceries");
	});

	it("shows the same expenses and categories in the app's own tables", async () => {
		const { container } = render(<AuthStory />);
		await showStep("See where it goes");
		expect(screen.getByText("Weekly shop")).toBeInTheDocument();
		// Both tables add up to the same total.
		expect(screen.getAllByText("$239.15")).toHaveLength(2);
		expect(container.querySelectorAll("table")).toHaveLength(2);
	});

	it("shows only the tables to people who already have an account", () => {
		const { container } = render(<AuthTables />);
		expect(container.querySelectorAll("table")).toHaveLength(2);
		for (const step of STEPS) {
			expect(screen.queryByText(step)).not.toBeInTheDocument();
		}
		expect(container.firstElementChild).toHaveAttribute("inert");
	});

	it("is only to look at", async () => {
		render(<AuthStory />);
		await showStep("Add expenses");
		expect(screen.getByLabelText("Amount").closest("[inert]")).not.toBeNull();
	});

	it("starts the step someone picks anew, and carries on from there", async () => {
		render(<AuthStory />);
		await showStep("Add expenses");
		expectCurrentStep("Add expenses");
		const line = screen.getByTestId("step-clock");
		await showStep("Add expenses");
		expectCurrentStep("Add expenses");
		expect(screen.getByTestId("step-clock")).not.toBe(line);
		finishLine();
		expectCurrentStep("See where it goes");
		finishLine();
		expectCurrentStep("Create a cycle");
	});

	it("changes the step with the arrow keys", () => {
		render(<AuthStory />);
		// Sent to the page, as jsdom lets the inert example form take the focus.
		const press = (key: string) => fireEvent.keyDown(document.body, { key });
		press("ArrowRight");
		expectCurrentStep("Add categories");
		press("ArrowLeft");
		press("ArrowLeft");
		expectCurrentStep("See where it goes");
		press("ArrowRight");
		expectCurrentStep("Create a cycle");
	});

	it("leaves the arrow keys to the field someone types in, and to shortcuts", async () => {
		render(
			<>
				<input aria-label="Email address" />
				<AuthStory />
			</>
		);
		await userEvent.keyboard("{Alt>}{ArrowRight}{/Alt}");
		expectCurrentStep("Create a cycle");
		await userEvent.type(
			screen.getByLabelText("Email address"),
			"ac{ArrowLeft}b"
		);
		expect(screen.getByLabelText("Email address")).toHaveValue("abc");
		expectCurrentStep("Create a cycle");
	});

	it("leaves the steps out on phones", () => {
		vi.stubGlobal("matchMedia", () => ({
			addEventListener: vi.fn(),
			matches: false,
			removeEventListener: vi.fn(),
		}));
		const { container } = render(<AuthShowcase hasSteps />);
		expect(container).toBeEmptyDOMElement();
	});
});
