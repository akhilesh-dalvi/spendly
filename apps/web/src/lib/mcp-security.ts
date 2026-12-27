export const mcpSecurityHeaders = [
	{
		key: "Content-Security-Policy",
		value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
	},
	{ key: "X-Frame-Options", value: "DENY" },
	{ key: "Referrer-Policy", value: "no-referrer" },
	{ key: "Cache-Control", value: "private, no-store" },
	{ key: "X-Content-Type-Options", value: "nosniff" },
] as const;
