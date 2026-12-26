"use client";

import { PieChart, Plus } from "lucide-react";
import Link from "next/link";
import { useCallback, useMemo } from "react";
import { Cell, Pie, PieChart as RechartsPieChart } from "recharts";
import {
	ChartContainer,
	ChartTooltip,
	ChartTooltipContent,
} from "@/components/ui/chart";
import { useCurrency } from "@/hooks/use-currency";
import { Button } from "./ui/button";
import { EmptyState } from "./ui/empty-state";

interface TypeStat {
	totalPlanned: number;
	totalSpent: number;
	typeColor?: string | null;
	typeId: string | null;
	typeName: string;
}

interface CategoryTypeChartProps {
	typeStats: TypeStat[];
}

export function CategoryTypeChart({ typeStats }: CategoryTypeChartProps) {
	const { format } = useCurrency();

	const chartData = useMemo(
		() =>
			typeStats
				.filter((stat) => stat.totalSpent > 0)
				.map((stat) => ({
					color:
						stat.typeColor ||
						(stat.typeId === null
							? "hsl(var(--muted-foreground))"
							: "hsl(var(--primary))"),
					fill:
						stat.typeColor ||
						(stat.typeId === null
							? "hsl(var(--muted-foreground))"
							: "hsl(var(--primary))"),
					name: stat.typeName,
					planned: stat.totalPlanned,
					value: stat.totalSpent,
				})),
		[typeStats]
	);

	const totalSpent = useMemo(
		() => chartData.reduce((acc, curr) => acc + curr.value, 0),
		[chartData]
	);

	const formatTooltipValue = useCallback(
		(
			value: number | string | ReadonlyArray<number | string>,
			name: number | string,
			item: { color?: string; payload?: { fill?: string } }
		) => {
			const numericValue = typeof value === "number" ? value : Number(value);
			const displayValue = Number.isFinite(numericValue)
				? format(numericValue)
				: String(value);
			const indicatorColor = item.payload?.fill || item.color;
			return (
				<div className="flex w-full items-center justify-between gap-4 leading-none">
					<div className="flex items-center gap-2">
						<span
							className="h-2.5 w-2.5 shrink-0 rounded-[2px]"
							style={{ backgroundColor: indicatorColor }}
						/>
						<span className="text-muted-foreground">{name}</span>
					</div>
					<span className="font-medium text-foreground tabular-nums">
						{displayValue}
					</span>
				</div>
			);
		},
		[format]
	);

	const chartConfig = useMemo(() => {
		const config: Record<string, { color: string; label: string }> = {};
		for (const stat of typeStats) {
			config[stat.typeName] = {
				color: stat.typeColor || "hsl(var(--primary))",
				label: stat.typeName,
			};
		}
		return config;
	}, [typeStats]);

	if (chartData.length === 0) {
		return (
			<EmptyState
				action={
					<Button asChild size="sm" variant="outline">
						<Link href="/expenses/new">
							<Plus className="mr-2 h-4 w-4" />
							Add Expense
						</Link>
					</Button>
				}
				className="min-h-[320px]"
				description="Add expenses to see a breakdown by category type."
				icon={<PieChart className="h-10 w-10" />}
				title="No spending data"
			/>
		);
	}

	return (
		<div className="flex flex-col items-center justify-center p-4">
			<ChartContainer
				className="mx-auto aspect-square max-h-[250px] w-full"
				config={chartConfig}
			>
				<RechartsPieChart>
					<ChartTooltip
						content={
							<ChartTooltipContent formatter={formatTooltipValue} hideLabel />
						}
						cursor={false}
					/>
					<Pie
						data={chartData}
						dataKey="value"
						innerRadius={60}
						nameKey="name"
						strokeWidth={5}
					>
						{chartData.map((entry) => (
							<Cell fill={entry.color} key={entry.name} />
						))}
					</Pie>
				</RechartsPieChart>
			</ChartContainer>
			<div className="mt-4 grid w-full grid-cols-2 gap-4 px-4">
				{chartData.map((item) => {
					const percentage =
						totalSpent > 0 ? (item.value / totalSpent) * 100 : 0;
					return (
						<div className="flex items-center gap-2" key={item.name}>
							<div
								className="h-3 w-3 rounded-full"
								style={{ backgroundColor: item.color }}
							/>
							<div className="flex flex-col">
								<div className="flex items-center gap-1.5">
									<span className="font-medium text-muted-foreground text-xs">
										{item.name}
									</span>
									<span className="font-bold text-[10px] text-muted-foreground/50 tabular-nums">
										{percentage.toFixed(0)}%
									</span>
								</div>
								<span className="font-bold text-sm tabular-nums">
									{format(item.value)}
									{item.planned > 0 && (
										<>
											<span className="mx-1 font-normal text-muted-foreground/40">
												/
											</span>
											<span className="font-medium text-muted-foreground/60 text-xs">
												{format(item.planned)}
											</span>
										</>
									)}
								</span>
							</div>
						</div>
					);
				})}
			</div>
		</div>
	);
}
