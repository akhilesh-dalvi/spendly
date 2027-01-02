"use client";

import dynamic from "next/dynamic";
import { useSyncExternalStore } from "react";

// Phones only show the form, so they shouldn't download the rest either.
const AuthStory = dynamic(
	async () => (await import("@/components/auth-story")).AuthStory,
	{ ssr: false }
);

const AuthTables = dynamic(
	async () => (await import("@/components/auth-story")).AuthTables,
	{ ssr: false }
);

const WIDE_SCREEN = "(min-width: 1024px)";

const subscribe = (onChange: () => void) => {
	const query = window.matchMedia(WIDE_SCREEN);
	query.addEventListener("change", onChange);
	return () => query.removeEventListener("change", onChange);
};
const isWideScreen = () => window.matchMedia(WIDE_SCREEN).matches;
const isWideOnServer = () => false;

export function AuthShowcase({ hasSteps }: { hasSteps: boolean }) {
	const isWide = useSyncExternalStore(subscribe, isWideScreen, isWideOnServer);
	if (!isWide) {
		return null;
	}
	return hasSteps ? <AuthStory /> : <AuthTables />;
}
