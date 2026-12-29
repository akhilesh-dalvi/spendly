"use client";

import type * as React from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

function InputGroup({ className, ...props }: React.ComponentProps<"div">) {
	return (
		// biome-ignore lint/a11y/useSemanticElements: shadcn/ui groups a control with its addons; a fieldset would change form semantics.
		<div
			className={cn(
				"group/input-group relative flex w-full items-center rounded-md border border-input shadow-xs outline-none transition-[color,box-shadow] dark:bg-input/30",
				"h-9 min-w-0",
				"has-[>[data-align=inline-start]]:[&>input]:pl-2",
				"has-[[data-slot=input-group-control]:focus-visible]:border-ring has-[[data-slot=input-group-control]:focus-visible]:ring-[3px] has-[[data-slot=input-group-control]:focus-visible]:ring-ring/50",
				"has-[[data-slot][aria-invalid=true]]:border-destructive has-[[data-slot][aria-invalid=true]]:ring-destructive/20 dark:has-[[data-slot][aria-invalid=true]]:ring-destructive/40",
				className
			)}
			data-slot="input-group"
			role="group"
			{...props}
		/>
	);
}

function InputGroupAddon({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			className={cn(
				"pointer-events-none order-first flex h-auto select-none items-center justify-center gap-2 py-1.5 pl-3 font-medium text-muted-foreground text-sm [&>svg:not([class*='size-'])]:size-4",
				className
			)}
			data-align="inline-start"
			data-slot="input-group-addon"
			{...props}
		/>
	);
}

function InputGroupInput({
	className,
	...props
}: React.ComponentProps<"input">) {
	return (
		<Input
			className={cn(
				"flex-1 rounded-none border-0 bg-transparent shadow-none focus-visible:ring-0 dark:bg-transparent",
				className
			)}
			data-slot="input-group-control"
			{...props}
		/>
	);
}

export { InputGroup, InputGroupAddon, InputGroupInput };
