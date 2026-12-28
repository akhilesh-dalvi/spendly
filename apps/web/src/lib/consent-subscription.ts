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
	update: (consent: UserConsent | undefined) => void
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
				update(watch.localQueryResult());
			} catch {
				update(undefined);
			}
		};
		unsubscribe = watch.onUpdate(refresh);
		refresh();
	} catch {
		update(undefined);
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
