import type { Metadata } from "next";
import { createAppMetadata } from "@/lib/seo";

export const metadata: Metadata = createAppMetadata({
	title: "Connect AI",
});

export default function McpLayout({ children }: { children: React.ReactNode }) {
	return children;
}
