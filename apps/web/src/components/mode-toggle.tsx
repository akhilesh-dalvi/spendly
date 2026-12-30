"use client";

import { Moon, Sun } from "lucide-react";
import { type MouseEvent, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { useThemeSwitch } from "@/hooks/use-theme-switch";
import { prepareThemeChange } from "@/lib/theme-transition";

/** Switches between light and dark. Settings can also follow the device. */
export function ModeToggle() {
	const { toggleTheme } = useThemeSwitch();
	const toggle = useCallback(
		(event: MouseEvent<HTMLButtonElement>) => toggleTheme(event.currentTarget),
		[toggleTheme]
	);

	return (
		<Button
			onClick={toggle}
			onPointerEnter={prepareThemeChange}
			size="icon"
			variant="outline"
		>
			<Sun className="h-[1.2rem] w-[1.2rem] rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" />
			<Moon className="absolute h-[1.2rem] w-[1.2rem] rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" />
			<span className="sr-only">Toggle theme</span>
		</Button>
	);
}
