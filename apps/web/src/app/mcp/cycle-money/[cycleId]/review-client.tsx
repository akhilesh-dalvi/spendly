"use client";

import { useUser } from "@clerk/nextjs";
import {
	type CycleMoneyReview,
	cycleMoneyCurrencySchema,
} from "@spendly/backend/convex/mcp/cycleMoneyReviewContracts";
import { useConvexAuth, useMutation } from "convex/react";
import Link from "next/link";
import { type FormEvent, useCallback, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardFooter,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
	Field,
	FieldDescription,
	FieldGroup,
	FieldLabel,
} from "@/components/ui/field";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@/components/ui/table";
import { confirmCycleMoney } from "@/lib/cycle-money-api";
import { LinkError } from "../../link-error";

function ReviewRows({ rows }: Pick<CycleMoneyReview, "rows">) {
	return (
		<Table>
			<caption>
				All {rows.length} unlabelled records covered by this confirmation.
				Amounts have no original recorded currency.
			</caption>
			<TableHeader>
				<TableRow>
					<TableHead>Record</TableHead>
					<TableHead>Date / category</TableHead>
					<TableHead>Amount (unlabelled)</TableHead>
				</TableRow>
			</TableHeader>
			<TableBody>
				{rows.map((row) => (
					<TableRow key={`${row.kind}:${row.id}`}>
						<TableCell className="whitespace-normal break-words">
							<p>
								{row.kind === "plan" ? "Plan" : "Expense"}:{" "}
								<bdi>{row.label}</bdi>
							</p>
							<p className="break-all text-muted-foreground text-xs">
								{row.id}
							</p>
						</TableCell>
						<TableCell className="whitespace-normal break-words">
							{row.date ? (
								<time dateTime={row.date}>{row.date}</time>
							) : (
								"Whole cycle"
							)}
							<p>
								<bdi>{row.categoryName ?? "Uncategorized"}</bdi>
							</p>
						</TableCell>
						<TableCell>{row.amount.toString()}</TableCell>
					</TableRow>
				))}
			</TableBody>
		</Table>
	);
}

export function CycleMoneyReviewClient({
	ownerId,
	review,
}: {
	ownerId: string;
	review: CycleMoneyReview;
}) {
	const { user } = useUser();
	const { isAuthenticated, isLoading } = useConvexAuth();
	const confirm = useMutation(confirmCycleMoney);
	const [currency, setCurrency] = useState("");
	const [acknowledged, setAcknowledged] = useState(false);
	const [pending, setPending] = useState(false);
	const [saved, setSaved] = useState(false);
	const [failed, setFailed] = useState(false);
	const submitting = useRef(false);

	const acknowledge = useCallback(
		(value: boolean | "indeterminate") => setAcknowledged(value === true),
		[]
	);
	const submit = useCallback(
		async (event: FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			const parsed = cycleMoneyCurrencySchema.safeParse(currency);
			if (
				!isAuthenticated ||
				user?.id !== ownerId ||
				!parsed.success ||
				!acknowledged ||
				submitting.current
			) {
				return;
			}
			submitting.current = true;
			setPending(true);
			try {
				const result = await confirm({
					currency: parsed.data,
					cycleId: review.cycle.id,
					snapshotHash: review.snapshotHash,
				});
				if (
					result.currency !== parsed.data ||
					!Number.isFinite(result.confirmedAt)
				) {
					setFailed(true);
					return;
				}
				setSaved(true);
			} catch {
				// No raw financial/authentication errors or automatic replacement reviews.
				setFailed(true);
			} finally {
				setPending(false);
			}
		},
		[
			acknowledged,
			confirm,
			currency,
			isAuthenticated,
			ownerId,
			review.cycle.id,
			review.snapshotHash,
			user?.id,
		]
	);

	if (isLoading) {
		return <output>Checking your Spendly login…</output>;
	}
	if (!isAuthenticated || user?.id !== ownerId) {
		return (
			<LinkError message="Sign in as the owner and reopen this cycle review. AI connection tokens cannot confirm historical currency." />
		);
	}
	if (failed) {
		return (
			<LinkError message="Currency confirmation could not be verified. Reload this page to check whether it was saved or to review changed records. Unsupported precision is never rounded." />
		);
	}
	if (saved) {
		return (
			<output>
				Currency confirmation saved as owner-confirmed {currency}, not original
				recorded evidence. No amounts or historical snapshots changed. Return to
				your AI app and ask for this cycle report again.
			</output>
		);
	}
	return (
		<form onSubmit={submit}>
			<Card>
				<CardHeader>
					<CardTitle>
						<h1>Review historical cycle currency</h1>
					</CardTitle>
					<CardDescription>
						<bdi>{review.cycle.name}</bdi>: {review.cycle.startDate} to{" "}
						{review.cycle.endDate} (end excluded).
					</CardDescription>
				</CardHeader>
				<CardContent className="flex flex-col gap-6">
					<p>
						This is an expense cycle, not necessarily a calendar month. Confirm
						only if you know the historical currency of every unlabelled record
						below. If their currencies differ or you are unsure, cancel.
					</p>
					<p>
						This saves separate owner-confirmed reporting evidence for these
						exact records only. It does not convert money, change your preferred
						currency, rewrite snapshots, assign account/ledger currency, or
						authorize financial writes. Changed records need a fresh review.
					</p>
					{review.recordedCurrencies.length > 0 && (
						<p>
							Other records already carry these currencies:{" "}
							{review.recordedCurrencies.join(", ")}. They remain unchanged and
							are reported separately.
						</p>
					)}
					{review.confirmation !== null && (
						<p>
							Current owner confirmation: {review.confirmation.currency}. You
							may explicitly correct it below; the original records still remain
							unchanged.
						</p>
					)}
					{review.rows.length === 0 ? (
						<p>
							No unlabelled monetary records need confirmation. Return to your
							AI app to read this cycle.
						</p>
					) : (
						<>
							<ReviewRows rows={review.rows} />
							<FieldGroup>
								<Field data-disabled={pending}>
									<FieldLabel htmlFor="historical-currency">
										Historical currency
									</FieldLabel>
									<Select
										disabled={pending}
										onValueChange={setCurrency}
										value={currency}
									>
										<SelectTrigger id="historical-currency">
											<SelectValue placeholder="Choose only if known" />
										</SelectTrigger>
										<SelectContent>
											<SelectGroup>
												{cycleMoneyCurrencySchema.options.map((code) => (
													<SelectItem key={code} value={code}>
														{code}
													</SelectItem>
												))}
											</SelectGroup>
										</SelectContent>
									</Select>
									<FieldDescription>
										No default is taken from today's preference.
									</FieldDescription>
								</Field>
								<Field data-disabled={pending} orientation="horizontal">
									<Checkbox
										checked={acknowledged}
										disabled={pending}
										id="known-currency"
										onCheckedChange={acknowledge}
									/>
									<FieldLabel htmlFor="known-currency">
										I know every unlabelled record listed here uses this one
										currency.
									</FieldLabel>
								</Field>
							</FieldGroup>
						</>
					)}
				</CardContent>
				<CardFooter className="flex flex-wrap gap-2">
					<Button asChild variant="outline">
						<Link href="/dashboard">Cancel</Link>
					</Button>
					{review.rows.length > 0 && (
						<Button
							disabled={pending || !currency || !acknowledged}
							type="submit"
						>
							{pending ? "Saving…" : "Confirm currency"}
						</Button>
					)}
				</CardFooter>
			</Card>
		</form>
	);
}
