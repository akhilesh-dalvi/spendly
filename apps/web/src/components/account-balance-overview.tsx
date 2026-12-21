import { formatAccountMoney } from "@/lib/accounts";

interface AccountBalanceTotal {
	currency: string;
	total: number;
}

interface AccountBalanceOverviewProps {
	activeAccountCount: number;
	balance?: AccountBalanceTotal;
	defaultAccountName?: string;
	defaultAccountTypeName?: string;
}

function MetricStatus({ children }: { children: string }) {
	return (
		<div className="mt-4 flex items-center gap-1.5">
			<div className="size-1.5 rounded-full bg-primary" />
			<p className="font-bold text-[10px] text-muted-foreground/60 uppercase tracking-wider">
				{children}
			</p>
		</div>
	);
}

export function AccountBalanceOverview({
	activeAccountCount,
	defaultAccountName,
	defaultAccountTypeName,
	balance,
}: AccountBalanceOverviewProps) {
	return (
		<div className="grid divide-y divide-border/40 md:grid-cols-3 md:divide-x md:divide-y-0">
			<div className="flex min-w-0 flex-col justify-between bg-card/5 p-6 transition-colors hover:bg-card/10">
				<div>
					<p className="font-bold text-[10px] text-muted-foreground/80 uppercase tracking-widest">
						Tracked balance
					</p>
					<h3 className="mt-2 font-medium text-3xl tabular-nums tracking-tight">
						{balance
							? formatAccountMoney(balance.total, balance.currency)
							: "-"}
					</h3>
				</div>
				<MetricStatus>
					{activeAccountCount === 1
						? "Across 1 account"
						: `Across ${activeAccountCount} accounts`}
				</MetricStatus>
			</div>

			<div className="flex min-w-0 flex-col justify-between bg-card/5 p-6 transition-colors hover:bg-card/10">
				<div>
					<p className="font-bold text-[10px] text-muted-foreground/80 uppercase tracking-widest">
						Active accounts
					</p>
					<h3 className="mt-2 font-medium text-3xl tabular-nums tracking-tight">
						{activeAccountCount}
					</h3>
				</div>
				<MetricStatus>Available for expenses</MetricStatus>
			</div>

			<div className="flex min-w-0 flex-col justify-between bg-card/5 p-6 transition-colors hover:bg-card/10">
				<div className="min-w-0">
					<p className="font-bold text-[10px] text-muted-foreground/80 uppercase tracking-widest">
						Default account
					</p>
					<h3 className="mt-2 truncate font-medium text-2xl tracking-tight">
						{defaultAccountName ?? "Not set"}
					</h3>
					{defaultAccountTypeName ? (
						<p className="mt-1 truncate text-muted-foreground text-xs">
							{defaultAccountTypeName}
						</p>
					) : null}
				</div>
				<MetricStatus>Expense preselection</MetricStatus>
			</div>
		</div>
	);
}
