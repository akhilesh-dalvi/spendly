"use client";

import { Button } from "../../components/ui/button";
import { LinkError } from "./link-error";

export default function McpError({
	retry,
}: {
	error: Error & { digest?: string };
	retry: () => void;
}) {
	return (
		<section className="flex flex-col gap-4">
			<h1 className="font-semibold text-2xl">Connection unavailable</h1>
			<LinkError message="The connection page could not be loaded. Try again, or start a fresh connection from your AI platform." />
			<Button onClick={retry} type="button" variant="outline">
				Try again
			</Button>
		</section>
	);
}
