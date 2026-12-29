"use client";

import { useUser } from "@clerk/nextjs";
import { api } from "@spendly/backend/convex/_generated/api";
import { useMutation } from "convex/react";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { reportError } from "@/lib/report-error";
import { canProvisionSpendlyUser } from "../lib/mcp-provisioning";

export function UserSync() {
	const { user } = useUser();
	const pathname = usePathname();
	const createUser = useMutation(api.users.create);
	const syncRef = useRef(false);

	useEffect(() => {
		if (canProvisionSpendlyUser(pathname) && user && !syncRef.current) {
			syncRef.current = true;
			const email = user.emailAddresses[0]?.emailAddress;
			if (email) {
				createUser({
					email,
					name: user.fullName || undefined,
				}).catch((err) => {
					reportError(err, { feature: "auth", operation: "sync" });
					syncRef.current = false;
				});
			}
		}
	}, [user, createUser, pathname]);

	return null;
}
