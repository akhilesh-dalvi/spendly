/** The most expenses the backend returns at once; see `expenses.list`. */
const MAX_LOADED_EXPENSES = 500;

/** Warns that sums may be incomplete once a list reaches the backend's limit. */
export function ExpenseLimitNotice({
	children,
	count,
}: {
	children: string;
	count: number;
}) {
	if (count < MAX_LOADED_EXPENSES) {
		return null;
	}
	return (
		<p className="text-muted-foreground text-sm" role="status">
			{children}
		</p>
	);
}
