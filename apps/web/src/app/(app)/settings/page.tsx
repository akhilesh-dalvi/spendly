"use client";

import { useClerk, useUser } from "@clerk/nextjs";
import { api } from "@spendly/backend/convex/_generated/api";
import {
	isSupportedCurrency,
	type SupportedCurrency,
} from "@spendly/backend/convex/domain/currencies";
import { useMutation, useQuery } from "convex/react";
import { ChevronLeft, Monitor, Moon, Sun } from "lucide-react";
import Link from "next/link";
import { type MouseEvent, useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import { AnalyticsSettings } from "@/components/analytics-settings";
import { CurrencyPicker } from "@/components/currency-picker";
import { SettingsRow } from "@/components/settings-row";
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
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useThemeSwitch } from "@/hooks/use-theme-switch";
import { hasNoDecimals } from "@/lib/currencies";
import { prepareThemeChange } from "@/lib/theme-transition";

/** Whole amounts, to show what changing the currency does. */
const formatExample = (currency: string) =>
	new Intl.NumberFormat("en-US", {
		currency,
		maximumFractionDigits: 0,
		style: "currency",
	}).format(100);

function SettingsHeader() {
	return (
		<div className="flex items-center gap-4">
			<Button asChild size="icon" variant="ghost">
				<Link aria-label="Back to dashboard" href="/dashboard">
					<ChevronLeft className="h-5 w-5" />
				</Link>
			</Button>
			<div>
				<h1 className="font-bold text-3xl tracking-tight">Settings</h1>
				<p className="text-muted-foreground text-sm max-sm:hidden">
					Manage your account settings and preferences.
				</p>
			</div>
		</div>
	);
}

function SettingsSkeleton() {
	return (
		<div className="space-y-8 py-3">
			<SettingsHeader />
			<Skeleton className="h-72 rounded-md" data-testid="settings-loading" />
		</div>
	);
}

export default function SettingsPage() {
	const { user: clerkUser } = useUser();
	const convexUser = useQuery(api.users.get);
	const updateCurrency = useMutation(api.users.updateCurrency);
	const { changeTheme, theme } = useThemeSwitch();
	const { openUserProfile } = useClerk();
	const manageProfile = useCallback(() => openUserProfile(), [openUserProfile]);
	const themeButtonRef = useRef<Element>(null);
	const rememberThemeButton = useCallback((event: MouseEvent) => {
		themeButtonRef.current =
			event.target instanceof Element ? event.target.closest("button") : null;
	}, []);
	const chooseTheme = useCallback(
		(value: string) => {
			// Choosing the current theme again clears the group; keep it instead.
			if (value) {
				changeTheme(value, themeButtonRef.current);
			}
		},
		[changeTheme]
	);

	const [pendingCurrency, setPendingCurrency] = useState<
		SupportedCurrency | undefined
	>();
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
		return <SettingsSkeleton />;
	}

	return (
		<div className="space-y-8 py-3">
			<SettingsHeader />

			<div className="divide-y rounded-md border">
				<div className="flex items-center justify-between gap-4 px-4 py-3">
					<div className="flex min-w-0 items-center gap-3">
						<Avatar className="size-10">
							<AvatarImage alt="" src={clerkUser?.imageUrl} />
							<AvatarFallback>
								{clerkUser?.firstName?.[0] ||
									clerkUser?.emailAddresses[0]?.emailAddress[0]}
							</AvatarFallback>
						</Avatar>
						<div className="min-w-0 text-sm">
							<p className="truncate font-medium">{clerkUser?.fullName}</p>
							<p className="truncate text-muted-foreground">
								{clerkUser?.primaryEmailAddress?.emailAddress}
							</p>
						</div>
					</div>
					<Button onClick={manageProfile} size="sm" variant="outline">
						<span>
							Manage<span className="max-sm:sr-only"> profile</span>
						</span>
					</Button>
				</div>
				<SettingsRow
					control={
						<CurrencyPicker
							align="end"
							className="h-8 w-auto"
							describedBy="settings-currency-description"
							id="settings-currency"
							labelledBy="settings-currency-label"
							onChange={selectCurrency}
							triggerRef={currencyTriggerRef}
							value={currentCurrency}
						/>
					}
					description="Amounts aren’t converted."
					id="settings-currency"
					title="Currency"
				/>
				<SettingsRow
					control={
						<ToggleGroup
							aria-labelledby="settings-theme-label"
							onClickCapture={rememberThemeButton}
							onPointerEnter={prepareThemeChange}
							onValueChange={chooseTheme}
							size="sm"
							type="single"
							value={theme}
							variant="outline"
						>
							<ToggleGroupItem value="light">
								<Sun aria-hidden="true" className="max-sm:hidden" />
								Light
							</ToggleGroupItem>
							<ToggleGroupItem value="dark">
								<Moon aria-hidden="true" className="max-sm:hidden" />
								Dark
							</ToggleGroupItem>
							<ToggleGroupItem value="system">
								<Monitor aria-hidden="true" className="max-sm:hidden" />
								System
							</ToggleGroupItem>
						</ToggleGroup>
					}
					id="settings-theme"
					title="Theme"
				/>
				<AnalyticsSettings />
			</div>
			<AlertDialog
				onOpenChange={handleCurrencyDialogOpenChange}
				open={pendingCurrency !== undefined}
			>
				<AlertDialogContent onCloseAutoFocus={restoreCurrencyFocus}>
					<AlertDialogHeader>
						<AlertDialogTitle>
							Show amounts in {pendingCurrency}?
						</AlertDialogTitle>
						<AlertDialogDescription>
							{pendingCurrency
								? `Only the symbol changes: ${formatExample(currentCurrency)} becomes ${formatExample(pendingCurrency)}.${hasNoDecimals(pendingCurrency) ? " Amounts show without decimals." : ""}`
								: null}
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
