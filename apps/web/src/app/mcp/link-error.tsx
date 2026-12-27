import Link from "next/link";
import { Alert, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";

export function LinkError({ message }: { message: string }) {
	return (
		<Alert variant="destructive">
			<AlertTitle>Connection needs attention</AlertTitle>
			<AlertDescription>
				<p>{message}</p>
				<div className="flex flex-wrap gap-2">
					<Button asChild variant="outline">
						<Link href="/dashboard">Open Spendly setup</Link>
					</Button>
					<Button asChild variant="outline">
						<Link href="/mcp">Connect AI</Link>
					</Button>
				</div>
			</AlertDescription>
		</Alert>
	);
}
