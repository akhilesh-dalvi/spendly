"use client";

import { ConvexProvider } from "convex/react";
import {
	type ReactNode,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { WithoutAnalytics } from "@/components/analytics-consent-provider";
import { CategoryForm } from "@/components/category-form";
import { CycleCategories } from "@/components/cycle-categories";
import { CycleForm } from "@/components/cycle-form";
import { ExpenseForm } from "@/components/expense-form";
import { ExpenseTable } from "@/components/expense-table";
import { SearchInput } from "@/components/ui/search-input";
import {
	exampleCategory,
	exampleCategoryStats,
	exampleClient,
	exampleCycle,
	exampleExpense,
	exampleExpenses,
	examplePreviousSpending,
} from "@/lib/example-data";
import { cn } from "@/lib/utils";

const doNothing = () => undefined;

/** Scales the real thing down to the room there is, without cutting it off. */
function FitToSpace({
	children,
	className,
}: {
	children: ReactNode;
	/** Sets the width to lay the content out at. */
	className: string;
}) {
	const spaceRef = useRef<HTMLDivElement>(null);
	const contentRef = useRef<HTMLDivElement>(null);
	const [transform, setTransform] = useState<string>();

	useLayoutEffect(() => {
		const space = spaceRef.current;
		const content = contentRef.current;
		if (!(space && content)) {
			return;
		}
		const scaleToFit = () => {
			const { clientHeight: height, clientWidth: width } = space;
			const { offsetHeight, offsetWidth } = content;
			const scale = Math.min(1, width / offsetWidth, height / offsetHeight);
			const left = (width - offsetWidth * scale) / 2;
			const top = (height - offsetHeight * scale) / 2;
			setTransform(`translate(${left}px, ${top}px) scale(${scale})`);
		};
		scaleToFit();
		const observer = new ResizeObserver(scaleToFit);
		observer.observe(space);
		observer.observe(content);
		return () => observer.disconnect();
	}, []);

	return (
		<div className="relative size-full" ref={spaceRef}>
			<div
				className={cn("absolute top-0 left-0 origin-top-left", className)}
				ref={contentRef}
				style={{ transform }}
			>
				{children}
			</div>
		</div>
	);
}

/** Looks like the dialog that the form opens in. */
function ExampleForm({
	children,
	description,
	title,
}: {
	children: ReactNode;
	description: string;
	title: string;
}) {
	return (
		<FitToSpace className="w-lg">
			<div className="grid gap-4 rounded-lg border bg-background p-6 shadow-lg">
				<div className="flex flex-col gap-2">
					<p className="font-semibold text-lg leading-none">{title}</p>
					<p className="text-muted-foreground text-sm">{description}</p>
				</div>
				{children}
			</div>
		</FitToSpace>
	);
}

function ExampleTables() {
	return (
		<FitToSpace className="w-[60rem] space-y-8">
			<CycleCategories
				cycleId={exampleCycle._id}
				isPlanOnly={false}
				onTypeChange={doNothing}
				period="current"
				previous={examplePreviousSpending}
				stats={exampleCategoryStats}
				type="all"
			/>
			<ExpenseTable
				expenses={exampleExpenses}
				onClearSearch={doNothing}
				search=""
				toolbar={
					<SearchInput
						onValueChange={doNothing}
						placeholder="Search expenses..."
						value=""
					/>
				}
			/>
		</FitToSpace>
	);
}

const STEPS: readonly { content: ReactNode; title: string }[] = [
	{
		content: (
			<ExampleForm
				description="Set up the next period you want to track."
				title="New cycle"
			>
				<CycleForm />
			</ExampleForm>
		),
		title: "Create a cycle",
	},
	{
		content: (
			<ExampleForm
				description="Create a new spending category for this cycle."
				title="Add Category"
			>
				<CategoryForm
					cycleId={exampleCycle._id}
					defaultValues={exampleCategory}
				/>
			</ExampleForm>
		),
		title: "Add categories",
	},
	{
		content: (
			<ExampleForm
				description="Log an expense in a few quick steps."
				title="Add Expense"
			>
				<ExpenseForm defaultValues={exampleExpense} />
			</ExampleForm>
		),
		title: "Add expenses",
	},
	{
		content: <ExampleTables />,
		title: "See where it goes",
	},
];

function StepButton({
	index,
	onEnd,
	onSelect,
	state,
	title,
	turn,
}: {
	index: number;
	onEnd: () => void;
	onSelect: (index: number) => void;
	state: "current" | "done" | "next";
	title: string;
	/** Changes whenever the line has to start anew. */
	turn: number;
}) {
	const select = useCallback(() => onSelect(index), [index, onSelect]);
	return (
		<button
			aria-current={state === "current" ? "step" : undefined}
			className={cn(
				"flex-1 rounded-sm pt-2 text-left text-sm outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
				state === "current"
					? "font-medium text-foreground"
					: "text-muted-foreground"
			)}
			onClick={select}
			type="button"
		>
			<span className="mb-3 block h-1 overflow-hidden rounded-full bg-foreground/10">
				{state === "next" ? null : (
					<span
						className={cn(
							"block h-full rounded-full bg-foreground/50",
							// The line is the clock: the next step follows when it is full.
							state === "current" &&
								"slide-in-from-left-full animate-in duration-[7s] ease-linear motion-reduce:animate-none"
						)}
						data-testid={state === "current" ? "step-clock" : undefined}
						key={turn}
						onAnimationEnd={onEnd}
					/>
				)}
			</span>
			{title}
		</button>
	);
}

const ARROW_STEPS: Partial<Record<string, number>> = {
	ArrowLeft: -1,
	ArrowRight: 1,
};

/** Arrows move the cursor in a field, and go back with Alt or Command. */
const isForSomethingElse = (event: KeyboardEvent) =>
	event.defaultPrevented ||
	event.altKey ||
	event.ctrlKey ||
	event.metaKey ||
	event.shiftKey ||
	(event.target instanceof Element &&
		event.target.closest("input, textarea, select, [contenteditable]") !==
			null);

const getState = (index: number, current: number) => {
	if (index === current) {
		return "current";
	}
	return index < current ? "done" : "next";
};

/** Real parts of the app with made-up data, only to look at. */
function Example({ children }: { children: ReactNode }) {
	return (
		<div
			// Its buttons are pale, so that the form's own button stands out.
			className="fade-in size-full animate-in duration-1000 [--primary-foreground:var(--muted-foreground)] [--primary:var(--muted)] motion-reduce:animate-none"
			inert
		>
			<WithoutAnalytics>
				<ConvexProvider client={exampleClient}>{children}</ConvexProvider>
			</WithoutAnalytics>
		</div>
	);
}

/** For people who already know how it works. */
export function AuthTables() {
	return (
		<Example>
			<ExampleTables />
		</Example>
	);
}

/**
 * How Spendly works, told with its own forms and tables and made-up data. It
 * goes round, and picking a step or using the arrow keys carries on from there.
 */
export function AuthStory() {
	// Every turn starts its line anew, even for the step that is already shown.
	const [{ current, turn }, setShown] = useState({ current: 0, turn: 0 });

	const move = useCallback(
		(steps: number) =>
			setShown((shown) => ({
				current: (shown.current + steps + STEPS.length) % STEPS.length,
				turn: shown.turn + 1,
			})),
		[]
	);
	const showNext = useCallback(() => move(1), [move]);
	const select = useCallback(
		(index: number) =>
			setShown((shown) => ({ current: index, turn: shown.turn + 1 })),
		[]
	);
	useEffect(() => {
		const handleKey = (event: KeyboardEvent) => {
			const steps = ARROW_STEPS[event.key];
			if (steps && !isForSomethingElse(event)) {
				move(steps);
			}
		};
		document.addEventListener("keydown", handleKey);
		return () => document.removeEventListener("keydown", handleKey);
	}, [move]);
	const { content, title } = STEPS[current];

	return (
		<div className="flex size-full flex-col gap-8">
			<div className="min-h-0 flex-1">
				<Example key={title}>{content}</Example>
			</div>
			<div className="flex gap-3">
				{STEPS.map((step, index) => (
					<StepButton
						index={index}
						key={step.title}
						onEnd={showNext}
						onSelect={select}
						state={getState(index, current)}
						title={step.title}
						turn={turn}
					/>
				))}
			</div>
		</div>
	);
}
