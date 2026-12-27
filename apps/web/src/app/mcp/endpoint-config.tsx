"use client";

import { useQueries } from "convex/react";
import { makeFunctionReference } from "convex/server";
import { Check, Copy } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "../../components/ui/card";
import { Field, FieldLabel } from "../../components/ui/field";
import { Skeleton } from "../../components/ui/skeleton";
import { serializeMcpConfig } from "../../lib/mcp-linking";
import { ConnectionsClient } from "./connections/connections-client";
import { SetupInstructions } from "./setup-instructions";

const publishedConfig = makeFunctionReference<
	"query",
	Record<string, never>,
	{ endpoint: string } | null
>("mcp/publishedConfig:get");
const publishedConfigRequest = {
	published: { args: {}, query: publishedConfig },
};

function readEndpoint(result: unknown): string {
	if (
		result &&
		typeof result === "object" &&
		"endpoint" in result &&
		typeof result.endpoint === "string" &&
		serializeMcpConfig(result.endpoint)
	) {
		return result.endpoint;
	}
	return "";
}

function ConnectionLink({ endpoint }: { endpoint: string }) {
	const [copied, setCopied] = useState(false);
	const [copyError, setCopyError] = useState("");

	useEffect(() => {
		if (!copied) {
			return;
		}
		const timer = setTimeout(() => setCopied(false), 800);
		return () => clearTimeout(timer);
	}, [copied]);

	const copyEndpoint = useCallback(async () => {
		setCopyError("");
		try {
			await navigator.clipboard.writeText(endpoint);
			setCopied(true);
		} catch {
			setCopied(false);
			setCopyError("Couldn’t copy the link. Select it and copy it yourself.");
		}
	}, [endpoint]);

	return (
		<Field>
			<FieldLabel asChild>
				<span>Spendly connection link</span>
			</FieldLabel>
			<div className="flex flex-wrap items-center gap-3 sm:flex-nowrap">
				<code className="min-w-0 select-all break-all text-sm">{endpoint}</code>
				<Button onClick={copyEndpoint} type="button" variant="outline">
					<span
						aria-hidden="true"
						className="relative size-4 shrink-0"
						data-icon="inline-start"
					>
						<Copy
							className={cn(
								"absolute inset-0 transition-all duration-200 motion-reduce:transition-none",
								copied && "-rotate-45 scale-50 opacity-0"
							)}
						/>
						<Check
							className={cn(
								"absolute inset-0 transition-all duration-200 motion-reduce:transition-none",
								!copied && "rotate-45 scale-50 opacity-0"
							)}
						/>
					</span>
					Copy link
				</Button>
			</div>
			<output className="sr-only">{copied ? "Link copied." : ""}</output>
			{Boolean(copyError) && <p role="alert">{copyError}</p>}
		</Field>
	);
}

function ConnectionUnavailable() {
	return (
		<Alert>
			<AlertDescription>
				AI connections aren’t available here right now.
			</AlertDescription>
		</Alert>
	);
}

function ConnectionSetup({ endpoint }: { endpoint: string }) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>Choose an app</CardTitle>
				<CardDescription>
					Copy the Spendly link, then follow the steps for your app.
				</CardDescription>
			</CardHeader>
			<CardContent className="flex flex-col gap-4">
				<ConnectionLink endpoint={endpoint} />
				<SetupInstructions />
			</CardContent>
		</Card>
	);
}

export function ConnectionPanel() {
	const published: unknown = useQueries(publishedConfigRequest).published;
	if (published === undefined) {
		return (
			<Skeleton aria-label="Loading AI connections" className="h-16 w-full" />
		);
	}
	const endpoint = readEndpoint(published);
	if (!endpoint) {
		// A disabled or older deployment cannot load grants either. Don’t
		// show setup steps or a second error for a feature that isn’t available.
		return <ConnectionUnavailable />;
	}
	return (
		<>
			<ConnectionSetup endpoint={endpoint} />
			<ConnectionsClient />
		</>
	);
}
