const NON_PROVISIONING_ROUTES = ["/mcp", "/sign-in", "/sign-up"] as const;

/** Login for an integration must not implicitly create a Spendly account. */
export function canProvisionSpendlyUser(pathname: string | null): boolean {
	return (
		Boolean(pathname) &&
		!NON_PROVISIONING_ROUTES.some(
			(route) => pathname === route || pathname?.startsWith(`${route}/`)
		)
	);
}
