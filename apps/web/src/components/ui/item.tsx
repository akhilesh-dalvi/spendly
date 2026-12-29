import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";

import { cn } from "@/lib/utils";

function ItemGroup({ className, ...props }: React.ComponentProps<"ul">) {
	return (
		<ul
			className={cn("group/item-group flex flex-col", className)}
			data-slot="item-group"
			{...props}
		/>
	);
}

const itemVariants = cva(
	"group/item flex flex-wrap items-center rounded-md border border-transparent text-sm outline-none transition-colors duration-100 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
	{
		defaultVariants: {
			size: "default",
		},
		variants: {
			size: {
				default: "gap-4 p-4",
				sm: "gap-2.5 px-4 py-3",
			},
		},
	}
);

function Item({
	className,
	size = "default",
	...props
}: React.ComponentProps<"div"> & VariantProps<typeof itemVariants>) {
	return (
		<div
			className={cn(itemVariants({ size }), className)}
			data-size={size}
			data-slot="item"
			{...props}
		/>
	);
}

function ItemMedia({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			className={cn(
				"flex shrink-0 items-center justify-center gap-2 bg-transparent group-has-[[data-slot=item-description]]/item:translate-y-0.5 group-has-[[data-slot=item-description]]/item:self-start [&_svg]:pointer-events-none",
				className
			)}
			data-slot="item-media"
			{...props}
		/>
	);
}

function ItemContent({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			className={cn(
				"flex flex-1 flex-col gap-1 [&+[data-slot=item-content]]:flex-none",
				className
			)}
			data-slot="item-content"
			{...props}
		/>
	);
}

function ItemTitle({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			className={cn(
				"flex w-fit items-center gap-2 font-medium text-sm leading-snug",
				className
			)}
			data-slot="item-title"
			{...props}
		/>
	);
}

function ItemDescription({ className, ...props }: React.ComponentProps<"p">) {
	return (
		<p
			className={cn(
				"line-clamp-2 text-balance font-normal text-muted-foreground text-sm leading-normal",
				className
			)}
			data-slot="item-description"
			{...props}
		/>
	);
}

function ItemActions({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			className={cn("flex items-center gap-2", className)}
			data-slot="item-actions"
			{...props}
		/>
	);
}

export {
	Item,
	ItemActions,
	ItemContent,
	ItemDescription,
	ItemGroup,
	ItemMedia,
	ItemTitle,
};
