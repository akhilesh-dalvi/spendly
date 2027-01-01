import {
	CURRENCY_DECIMALS,
	isSupportedCurrency,
} from "@spendly/backend/convex/domain/currencies";
import { TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import type { HighImpactApprovalView } from "@/lib/high-impact-approval";

type Proposal = HighImpactApprovalView["proposal"];

const formatApprovalAmount = (amount: number, currency: string | null) =>
	currency && isSupportedCurrency(currency)
		? new Intl.NumberFormat("en-US", {
				currency,
				maximumFractionDigits: 6,
				minimumFractionDigits: CURRENCY_DECIMALS[currency],
				style: "currency",
			}).format(amount)
		: String(amount);

function NegativeBalanceWarning({ message }: { message: string }) {
	return (
		<Popover>
			<PopoverTrigger asChild>
				<Button
					aria-label={`Negative balance: ${message}`}
					size="icon-xs"
					type="button"
					variant="ghost"
				>
					<TriangleAlert aria-hidden="true" />
				</Button>
			</PopoverTrigger>
			<PopoverContent className="max-w-64 text-sm" sideOffset={4}>
				<bdi>{message}</bdi>
			</PopoverContent>
		</Popover>
	);
}

function BalanceEffects({ proposal }: { proposal: Proposal }) {
	const warning = proposal.warnings[0]?.message;
	if (proposal.balances.length === 0) {
		return warning ? <NegativeBalanceWarning message={warning} /> : null;
	}
	const hasNegativeBalance = proposal.balances.some(({ after }) => after < 0);
	return (
		<section aria-label="Balance changes" className="flex flex-col gap-3">
			<h2 className="flex items-center gap-1 font-semibold text-lg">
				Balance changes
				{warning && !hasNegativeBalance && (
					<NegativeBalanceWarning message={warning} />
				)}
			</h2>
			<Card className="py-0">
				<CardContent className="px-4">
					<ul className="divide-y">
						{proposal.balances.map(
							({
								accountId,
								after,
								before,
								delta,
								currency,
								ledgerEntries,
							}) => (
								<li className="flex flex-col gap-2 py-3" key={accountId}>
									{proposal.balances.length > 1 && (
										<p className="font-medium">
											<bdi>
												{proposal.targets.find(({ id }) => id === accountId)
													?.name ?? accountId}
											</bdi>
										</p>
									)}
									<dl className="grid grid-cols-3 gap-2 text-sm [&_dd]:text-base">
										<div>
											<dt className="text-muted-foreground">Before</dt>
											<dd className="tabular-nums">
												{formatApprovalAmount(before, currency)}
											</dd>
										</div>
										<div>
											<dt className="text-muted-foreground">Change</dt>
											<dd className="tabular-nums">
												{delta > 0 && "+"}
												{formatApprovalAmount(delta, currency)}
											</dd>
										</div>
										<div>
											<dt className="text-muted-foreground">After</dt>
											<dd className="flex min-h-6 flex-wrap items-center gap-x-1 font-semibold tabular-nums">
												{formatApprovalAmount(after, currency)}
												{after < 0 && (
													<NegativeBalanceWarning
														message={
															warning ?? "The resulting balance is negative."
														}
													/>
												)}
											</dd>
										</div>
									</dl>
									{ledgerEntries ? (
										<ul
											aria-label="Ledger entries to add"
											className="flex flex-col gap-1 text-sm"
										>
											{ledgerEntries.map(({ amount, date }) => (
												<li key={date}>
													<time dateTime={date}>{date}</time>:{" "}
													{`${amount > 0 ? "+" : ""}${formatApprovalAmount(amount, currency)}`}
												</li>
											))}
										</ul>
									) : null}
								</li>
							)
						)}
					</ul>
				</CardContent>
			</Card>
			{proposal.operation === "transfer" && (
				<p className="text-muted-foreground text-xs">
					This updates Spendly balances only. No money moves between banks.
				</p>
			)}
		</section>
	);
}

function AdditionalEffects({ proposal }: { proposal: Proposal }) {
	const { affectedExpenses, affectedCategories, deletedCategories } =
		proposal.counts;
	return (
		<>
			{affectedExpenses > 0 && <li>Affected expenses: {affectedExpenses}</li>}
			{affectedCategories > 0 && (
				<li>Affected categories: {affectedCategories}</li>
			)}
			{deletedCategories > 0 && (
				<li>Additional categories to delete: {deletedCategories}</li>
			)}
			{Boolean(proposal.defaultAccount.cleared) && (
				<li>
					Default account <bdi>{proposal.defaultAccount.before?.name}</bdi> will
					be cleared without a replacement.
				</li>
			)}
			{proposal.archive ? (
				<li>
					Status: {proposal.archive.before ? "Archived" : "Active"} →{" "}
					{proposal.archive.after ? "Archived" : "Active"}
				</li>
			) : null}
		</>
	);
}

function RecordFact({
	label,
	children,
}: {
	label: string;
	children: ReactNode;
}) {
	return (
		<div className="min-w-0">
			<dt className="text-muted-foreground text-sm capitalize">{label}</dt>
			<dd className="break-words font-medium text-base">{children}</dd>
		</div>
	);
}

function RecordSummary({ proposal }: { proposal: Proposal }) {
	const date = proposal.expense?.date ?? proposal.date;
	const note = proposal.expense?.note ?? proposal.note;
	const records = proposal.targets;
	const noteRepeatsExpense = records.some(
		(target) => target.kind === "expense" && target.name === note
	);
	return (
		<div className="flex flex-col gap-2">
			<dl className="grid grid-cols-2 gap-x-5 gap-y-3 sm:grid-cols-3">
				{proposal.expense ? (
					<RecordFact label="Amount">
						{formatApprovalAmount(
							proposal.expense.amount,
							proposal.expense.currency
						)}
					</RecordFact>
				) : null}
				{records.map((target) => (
					<RecordFact
						key={`${target.kind}-${target.id}`}
						label={target.kind.replaceAll("_", " ")}
					>
						<bdi>{target.name}</bdi>
					</RecordFact>
				))}
				{date !== null && (
					<RecordFact label="Date">
						<time dateTime={date}>{date}</time>
					</RecordFact>
				)}
				{note && !noteRepeatsExpense && (
					<RecordFact label="Note">
						<bdi>{note}</bdi>
					</RecordFact>
				)}
			</dl>
		</div>
	);
}

/** Render stored names, notes and effects as text, never as markup. */
export function OperationEffects({ proposal }: { proposal: Proposal }) {
	const occurrences = new Map<string, number>();
	const effects = proposal.effects.map((effect) => {
		const occurrence = occurrences.get(effect) ?? 0;
		occurrences.set(effect, occurrence + 1);
		return { effect, key: JSON.stringify([effect, occurrence]) };
	});
	return (
		<div className="flex flex-col gap-5 break-words text-base">
			<section aria-label="What will change" className="flex flex-col gap-3">
				<h2 className="font-semibold text-lg">What will change</h2>
				{!proposal.changed && <p>No changes needed.</p>}
				<ul
					aria-label="Exact effects"
					className="flex list-disc flex-col gap-2 pl-5"
				>
					{effects.map(({ effect, key }) => (
						<li key={key}>
							<bdi>{effect}</bdi>
						</li>
					))}
					<AdditionalEffects proposal={proposal} />
				</ul>
				<RecordSummary proposal={proposal} />
			</section>
			<BalanceEffects proposal={proposal} />
		</div>
	);
}
