"use client";

import { useClerk, useUser } from "@clerk/nextjs";
import { api } from "@spendly/backend/convex/_generated/api";
import { useMutation, useQuery } from "convex/react";
import { BadgeCheck, ChevronLeft, Globe, Moon, Sun } from "lucide-react";
import Link from "next/link";
import { useTheme } from "next-themes";
import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import { AnalyticsSettings } from "@/components/analytics-settings";
import {
	AlertDialog,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	isSupportedCurrency,
	SUPPORTED_CURRENCIES,
	type SupportedCurrency,
} from "@/lib/currencies";

export default function SettingsPage() {
	const { user: clerkUser } = useUser();
	const convexUser = useQuery(api.users.get);
	const updateCurrency = useMutation(api.users.updateCurrency);
	const { theme, setTheme } = useTheme();
	const { openUserProfile } = useClerk();
	const manageProfile = useCallback(() => openUserProfile(), [openUserProfile]);
	const lightTheme = useCallback(() => setTheme("light"), [setTheme]);
	const darkTheme = useCallback(() => setTheme("dark"), [setTheme]);
	const systemTheme = useCallback(() => setTheme("system"), [setTheme]);

	const [pendingCurrency, setPendingCurrency] = useState<SupportedCurrency>();
	const [isSavingCurrency, setIsSavingCurrency] = useState(false);
	const currencyTriggerRef = useRef<HTMLButtonElement>(null);
	const currentCurrency = convexUser?.currency || "USD";
	const handleCurrencyDialogOpenChange = (open: boolean) => {
		if (!(open || isSavingCurrency)) {
			setPendingCurrency(undefined);
		}
	};
	const restoreCurrencyFocus = (event: Event) => {
		event.preventDefault();
		currencyTriggerRef.current?.focus();
	};

	const selectCurrency = (value: string) => {
		if (!isSupportedCurrency(value)) {
			toast.error("Unsupported currency");
			return;
		}
		if (value !== currentCurrency) {
			setPendingCurrency(value);
		}
	};

	const confirmCurrency = async () => {
		if (!pendingCurrency || isSavingCurrency) {
			return;
		}
		if (pendingCurrency === currentCurrency) {
			setPendingCurrency(undefined);
			return;
		}
		setIsSavingCurrency(true);
		try {
			await updateCurrency({ currency: pendingCurrency });
			setPendingCurrency(undefined);
			toast.success(`Currency updated to ${pendingCurrency}`);
		} catch {
			toast.error("Failed to update currency");
		} finally {
			setIsSavingCurrency(false);
		}
	};

	if (convexUser === undefined) {
		return null;
	}

	return (
		<div className="space-y-8 py-3">
			<div className="flex items-center gap-4">
				<Button asChild size="icon" variant="ghost">
					<Link href="/dashboard">
						<ChevronLeft className="h-5 w-5" />
					</Link>
				</Button>
				<div>
					<h1 className="font-bold text-3xl tracking-tight">Settings</h1>
					<p className="text-muted-foreground text-sm">
						Manage your account settings and preferences.
					</p>
				</div>
			</div>

			<div className="grid gap-8">
				<Card className="overflow-hidden border-none bg-accent/5 shadow-none">
					<CardContent className="space-y-6">
						<div className="flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
							<div className="flex items-center gap-4">
								<Avatar className="h-16 w-16 border-2 border-background shadow-sm">
									<AvatarImage src={clerkUser?.imageUrl} />
									<AvatarFallback className="bg-primary/5 text-xl">
										{clerkUser?.firstName?.[0] ||
											clerkUser?.emailAddresses[0]?.emailAddress[0]}
									</AvatarFallback>
								</Avatar>
								<div className="space-y-1">
									<p className="font-medium text-lg leading-none">
										{clerkUser?.fullName}
									</p>
									<p className="text-muted-foreground text-sm">
										{clerkUser?.primaryEmailAddress?.emailAddress}
									</p>
								</div>
							</div>
							<Button onClick={manageProfile} variant="outline">
								Manage profile
							</Button>
						</div>
					</CardContent>
				</Card>

				<AnalyticsSettings />

				<section className="space-y-4">
					<div className="flex items-center gap-2">
						<BadgeCheck className="h-4 w-4 text-primary" />
						<h2 className="font-semibold text-lg">Preferences</h2>
					</div>
					<div className="grid gap-4 sm:grid-cols-2">
						<Card>
							<CardHeader className="pb-3">
								<div className="flex items-center gap-2">
									<Globe className="h-4 w-4 text-muted-foreground" />
									<CardTitle className="text-base" id="settings-currency-label">
										Currency
									</CardTitle>
								</div>
								<CardDescription id="settings-currency-description">
									Preferred currency. Amounts aren’t converted.
								</CardDescription>
							</CardHeader>
							<CardContent>
								<Select onValueChange={selectCurrency} value={currentCurrency}>
									<SelectTrigger
										aria-describedby="settings-currency-description"
										aria-labelledby="settings-currency-label"
										ref={currencyTriggerRef}
									>
										<SelectValue placeholder="Select currency" />
									</SelectTrigger>
									<SelectContent>
										<SelectGroup>
											{SUPPORTED_CURRENCIES.map((c) => (
												<SelectItem key={c.value} value={c.value}>
													{c.label} ({c.value})
												</SelectItem>
											))}
										</SelectGroup>
									</SelectContent>
								</Select>
							</CardContent>
						</Card>

						<Card>
							<CardHeader className="pb-3">
								<div className="flex items-center gap-2">
									{theme === "dark" ? (
										<Moon className="h-4 w-4 text-muted-foreground" />
									) : (
										<Sun className="h-4 w-4 text-muted-foreground" />
									)}
									<CardTitle className="text-base">Theme</CardTitle>
								</div>
								<CardDescription>
									Switch between light and dark mode.
								</CardDescription>
							</CardHeader>
							<CardContent>
								<div className="flex gap-2">
									<Button
										className="flex-1"
										onClick={lightTheme}
										size="sm"
										variant={theme === "light" ? "secondary" : "ghost"}
									>
										<Sun className="mr-2 h-4 w-4" />
										Light
									</Button>
									<Button
										className="flex-1"
										onClick={darkTheme}
										size="sm"
										variant={theme === "dark" ? "secondary" : "ghost"}
									>
										<Moon className="mr-2 h-4 w-4" />
										Dark
									</Button>
									<Button
										className="flex-1"
										onClick={systemTheme}
										size="sm"
										variant={theme === "system" ? "secondary" : "ghost"}
									>
										System
									</Button>
								</div>
							</CardContent>
						</Card>
					</div>
				</section>
			</div>
			<AlertDialog
				onOpenChange={handleCurrencyDialogOpenChange}
				open={pendingCurrency !== undefined}
			>
				<AlertDialogContent onCloseAutoFocus={restoreCurrencyFocus}>
					<AlertDialogHeader>
						<AlertDialogTitle>
							Change preferred currency to {pendingCurrency}?
						</AlertDialogTitle>
						<AlertDialogDescription>
							Spending, budgets, and all account balances will show{" "}
							{pendingCurrency}. No amounts are converted.{" "}
							<span className="mt-2 block">
								Display example: 100 {currentCurrency} may appear as 100{" "}
								{pendingCurrency}.
							</span>
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel disabled={isSavingCurrency}>
							Cancel
						</AlertDialogCancel>
						<Button
							disabled={isSavingCurrency}
							onClick={confirmCurrency}
							type="button"
						>
							{isSavingCurrency ? "Changing currency…" : "Change currency"}
						</Button>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
}
