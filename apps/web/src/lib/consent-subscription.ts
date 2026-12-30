interface UserConsent {
	allowed: boolean;
	analyticsSubject?: string | null;
	decision?: string;
	generation: number | null;
	requiredNoticeVersion?: string;
	stale?: boolean;
	subject: string | null;
}

interface ConsentWatch {
	localQueryResult: () => UserConsent | undefined;
	onUpdate: (callback: () => void) => () => void;
}

/** Query errors must disable analytics, not throw through the application tree. */
export function observeUserConsent(
	createWatch: () => ConsentWatch,
	/** `failed` tells a preference that cannot be read from one still loading. */
	update: (consent: UserConsent | undefined, failed: boolean) => void
): () => void {
	let active = true;
	let unsubscribe: (() => void) | undefined;
	try {
		const watch = createWatch();
		const refresh = () => {
			if (!active) {
				return;
			}
			try {
				update(watch.localQueryResult(), false);
			} catch {
				update(undefined, true);
			}
		};
		unsubscribe = watch.onUpdate(refresh);
		refresh();
	} catch {
		update(undefined, true);
	}
	return () => {
		active = false;
		try {
			unsubscribe?.();
		} catch {
			// Optional analytics cleanup must not interrupt navigation.
		}
	};
}
