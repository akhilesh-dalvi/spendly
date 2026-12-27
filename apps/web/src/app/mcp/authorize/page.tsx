import {
	parseAuthorizationRequest,
	safeMcpError,
} from "../../../lib/mcp-linking";
import { LinkError } from "../link-error";
import { AuthorizeClient } from "./authorize-client";

export default async function AuthorizePage({
	searchParams,
}: {
	searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
	const params = await searchParams;
	const request = Object.keys(params).some((key) => key !== "request")
		? null
		: parseAuthorizationRequest(params.request);
	return (
		<section className="flex flex-col gap-6">
			{request ? (
				<AuthorizeClient key={request} request={request} />
			) : (
				<LinkError message={safeMcpError("request")} />
			)}
		</section>
	);
}
