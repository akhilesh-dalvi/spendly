import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ConnectionPanel } from "../../mcp/endpoint-config";

export default function McpPage() {
	return (
		<section className="flex flex-col gap-8 py-3">
			<header className="flex items-center gap-4">
				<Button asChild size="icon" variant="ghost">
					<Link aria-label="Back to dashboard" href="/dashboard">
						<ChevronLeft />
					</Link>
				</Button>
				<div className="flex flex-col gap-1">
					<h1 className="font-bold text-3xl tracking-tight">
						Connect Spendly to your AI
					</h1>
					<p className="text-muted-foreground text-sm">
						Ask ChatGPT, Claude, or another AI app to check your spending or log
						an expense.
					</p>
				</div>
			</header>
			<ConnectionPanel />
		</section>
	);
}
