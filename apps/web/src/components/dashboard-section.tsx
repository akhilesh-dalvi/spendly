import type { ReactNode } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

interface DashboardSectionProps {
	action?: ReactNode;
	children: ReactNode;
	className?: string;
	headerClassName?: string;
	title: string;
}

export function DashboardSection({
	title,
	action,
	children,
	className,
	headerClassName,
}: DashboardSectionProps) {
	return (
		<Card className={cn("border-none bg-transparent shadow-none", className)}>
			<CardHeader
				className={cn(
					"flex flex-row items-center justify-between px-0",
					headerClassName
				)}
			>
				<CardTitle className="font-bold text-xl">{title}</CardTitle>
				{Boolean(action) && (
					<div className="flex items-center gap-2">{action}</div>
				)}
			</CardHeader>
			<CardContent className="px-0">{children}</CardContent>
		</Card>
	);
}
