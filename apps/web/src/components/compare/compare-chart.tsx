import { useCallback } from "react";
import { CategoryIcon } from "@/components/category-icon";
import {
	type ComparedAmounts,
	type ComparedCategory,
	type ComparedCycle,
	type Comparison,
	describeChange,
	hasOnlyPlan,
} from "@/components/compare/comparison";
import { getMainAmount } from "@/components/compare/plan-status";
import { Item } from "@/components/ui/item";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

type Format = (amount: number) => string;

/** What was spent as a bar, and what was planned as a line across it. */
function BudgetBar({
	amounts: { planned, spent },
	isDimmed,
	label,
	max,
}: {
	amounts: ComparedAmounts;
	isDimmed: boolean;
	label: string;
	/** The amount that takes the whole width. */
	max: number;
}) {
	const toWidth = (amount: number) => `${(amount / max) * 100}%`;
	return (
		<span aria-label={label} className="relative h-3" role="img">
			{spent > 0 ? (
				<span
					className={cn(
						"absolute inset-y-0 left-0 min-w-0.5 rounded-r-sm",
						isDimmed ? "bg-primary/35" : "bg-primary"
					)}
					data-slot="spent-bar"
					style={{ width: toWidth(spent) }}
				/>
			) : null}
			{planned ? (
				<span
					// Ringed, to stay visible on top of the bar.
					className="absolute -inset-y-1 -ml-px w-0.5 bg-muted-foreground ring-2 ring-background"
					data-slot="planned-line"
					style={{ left: toWidth(planned) }}
				/>
			) : null}
		</span>
	);
}

/** The bar in words, for those who can't see it. */
function describeAmounts(
	{ period, planned, spent }: ComparedAmounts,
	format: Format
) {
	if (planned === undefined) {
		return `${format(spent)} spent, no plan`;
	}
	return hasOnlyPlan({ period, spent })
		? `Nothing spent yet of ${format(planned)} planned`
		: `${format(spent)} spent of ${format(planned)} planned`;
}

/** What the bar can't say exactly: how far spending is from the plan. */
function Difference({
	amounts,
	format,
}: {
	amounts: ComparedAmounts;
	format: Format;
}) {
	const { left, planned, spent } = amounts;
	if (left === undefined || planned === undefined) {
		return <>{format(spent)} spent</>;
	}
	if (hasOnlyPlan(amounts)) {
		return <>{format(planned)} planned</>;
	}
	return (
		<span className={cn(left < 0 && "font-medium text-foreground")}>
			{format(Math.abs(left))} {left < 0 ? "over" : "left"}
		</span>
	);
}

/** Planned, spent and the difference, each on a line of its own. */
function AmountsList({
	amounts,
	cycleName,
	format,
}: {
	amounts: ComparedAmounts;
	cycleName: string;
	format: Format;
}) {
	const { left, planned, spent } = amounts;
	const isPlanOnly = hasOnlyPlan(amounts);
	const lines = [
		{
			label: "Planned",
			value: planned === undefined ? "No plan" : format(planned),
		},
		{ label: "Spent", value: isPlanOnly ? "-" : format(spent) },
	];
	if (left !== undefined && !isPlanOnly) {
		lines.push({
			label: left < 0 ? "Over" : "Left",
			value: format(Math.abs(left)),
		});
	}
	return (
		<div className="flex flex-col gap-1 tabular-nums">
			<p className="font-medium">{cycleName}</p>
			<dl className="grid grid-cols-[auto_auto] gap-x-6 gap-y-0.5">
				{lines.map(({ label, value }) => (
					<div className="contents" key={label}>
						<dt className="opacity-70">{label}</dt>
						<dd className="text-right">{value}</dd>
					</div>
				))}
			</dl>
		</div>
	);
}

const ROW_CLASS = "col-span-3 grid grid-cols-subgrid items-center py-1";

/** A cycle's bar and difference, with the amounts behind it on hover. */
function CycleRow({
	amounts,
	cycle,
	format,
	isDimmed,
	max,
}: {
	amounts: ComparedAmounts | undefined;
	cycle: ComparedCycle;
	format: Format;
	isDimmed: boolean;
	max: number;
}) {
	const name = (
		<span className="max-w-24 truncate" title={cycle.name}>
			{cycle.shortName}
		</span>
	);
	if (!amounts || getMainAmount(amounts) === undefined) {
		return (
			<li className={ROW_CLASS}>
				{name}
				<span className="col-start-3 text-right">-</span>
			</li>
		);
	}
	const label = describeAmounts(amounts, format);
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<li className={ROW_CLASS}>
					{name}
					<BudgetBar
						amounts={amounts}
						isDimmed={isDimmed}
						label={label}
						max={max}
					/>
					<span className="whitespace-nowrap text-right">
						<Difference amounts={amounts} format={format} />
					</span>
				</li>
			</TooltipTrigger>
			<TooltipContent sideOffset={4}>
				<AmountsList amounts={amounts} cycleName={cycle.name} format={format} />
			</TooltipContent>
		</Tooltip>
	);
}

/** One category with a line for each cycle, however many there are. */
function CategoryBox({
	category,
	comparison: { cycles, from, to },
	format,
	onOpen,
}: {
	category: ComparedCategory;
	comparison: Comparison;
	format: Format;
	onOpen: (category: ComparedCategory) => void;
}) {
	const open = useCallback(() => onOpen(category), [category, onOpen]);
	const { amounts, average, change } = category;
	const max = Math.max(
		1,
		...amounts.flatMap((amount) => [amount?.spent ?? 0, amount?.planned ?? 0])
	);
	const isDimmed = ({ id }: ComparedCycle) =>
		from !== undefined && id !== from.id && id !== to?.id;
	return (
		<Item
			className="h-full cursor-pointer flex-col flex-nowrap items-stretch justify-start gap-2 rounded-lg border-border hover:bg-muted/50 has-[button:focus-visible]:ring-2 has-[button:focus-visible]:ring-ring"
			onClick={open}
		>
			<div className="flex items-start justify-between gap-3">
				<h3 className="min-w-0">
					{/* Opens the box from the keyboard; its click bubbles to the box. */}
					<button
						aria-label={`Open ${category.name}`}
						className="flex max-w-full cursor-pointer items-center gap-2 text-left outline-none"
						type="button"
					>
						<CategoryIcon color={category.color} icon={category.icon} />
						<span className="truncate font-medium text-sm">
							{category.name}
						</span>
					</button>
				</h3>
				{change === undefined ? null : (
					<p className="flex shrink-0 flex-col items-end text-xs tabular-nums">
						<span className="font-medium text-sm leading-6">
							{change === 0 ? "No change" : describeChange(change, format)}
						</span>
						{average === undefined ? null : (
							<span className="text-muted-foreground">
								{format(average)} average
							</span>
						)}
					</p>
				)}
			</div>
			<ul className="grid grid-cols-[auto_minmax(3rem,1fr)_auto] gap-x-3 text-muted-foreground text-xs tabular-nums">
				{cycles.map((cycle, index) => (
					<CycleRow
						amounts={amounts[index]}
						cycle={cycle}
						format={format}
						isDimmed={isDimmed(cycle)}
						key={cycle.id}
						max={max}
					/>
				))}
			</ul>
		</Item>
	);
}

/**
 * Every category as bars on a scale of its own, to see what changed between
 * two cycles or how several went.
 */
export function CompareChart({
	categories,
	comparison,
	format,
	onOpen,
}: {
	/** The ones to show, in order. */
	categories: ComparedCategory[];
	comparison: Comparison;
	format: Format;
	onOpen: (category: ComparedCategory) => void;
}) {
	return (
		<ul
			aria-label="Categories"
			className="grid gap-3 sm:grid-cols-[repeat(auto-fill,minmax(22rem,1fr))]"
		>
			{categories.map((category) => (
				<li key={category.key}>
					<CategoryBox
						category={category}
						comparison={comparison}
						format={format}
						onOpen={onOpen}
					/>
				</li>
			))}
		</ul>
	);
}

/** What the parts of the chart stand for. */
export function CompareChartKey() {
	return (
		<p className="flex items-center gap-4 px-2 text-muted-foreground text-xs">
			<span className="flex items-center gap-1.5">
				<span aria-hidden="true" className="h-3 w-5 rounded-r-sm bg-primary" />
				Spent
			</span>
			<span className="flex items-center gap-1.5">
				<span aria-hidden="true" className="h-4 w-0.5 bg-muted-foreground" />
				Planned
			</span>
		</p>
	);
}
