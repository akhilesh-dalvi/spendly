import { useTheme } from "next-themes";
import { useCallback } from "react";
import { applyFrom } from "@/lib/theme-transition";

/** The theme, and ways to change it that grow the new colors from an element. */
export function useThemeSwitch() {
	const { resolvedTheme, setTheme, systemTheme, theme } = useTheme();
	const changeTheme = useCallback(
		async (next: string, origin: Element | null) => {
			const apply = () => setTheme(next);
			const shown = next === "system" ? systemTheme : next;
			if (!origin || shown === resolvedTheme) {
				apply();
				return;
			}
			await applyFrom(origin, apply);
		},
		[resolvedTheme, setTheme, systemTheme]
	);
	const toggleTheme = useCallback(
		(origin: Element) =>
			applyFrom(origin, () => {
				// Read here, not at the click: a quick click before this one may still
				// have been waiting to be applied.
				const isDark = document.documentElement.classList.contains("dark");
				setTheme(isDark ? "light" : "dark");
			}),
		[setTheme]
	);
	return { changeTheme, theme, toggleTheme };
}
