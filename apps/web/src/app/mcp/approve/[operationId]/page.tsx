import {
	highImpactApprovalError,
	parseApprovalOperationId,
} from "../../../../lib/high-impact-approval";
import { LinkError } from "../../link-error";
import { ApprovalClient } from "./approval-client";

export default async function ApprovalPage({
	params,
	searchParams,
}: {
	params: Promise<{ operationId: string }>;
	searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
	const route = await params;
	const query = await searchParams;
	const operationId =
		Object.keys(query).length === 0
			? parseApprovalOperationId(route.operationId)
			: null;
	return (
		<section className="flex flex-col gap-6">
			{operationId ? (
				<ApprovalClient key={operationId} operationId={operationId} />
			) : (
				<LinkError message={highImpactApprovalError()} />
			)}
		</section>
	);
}
