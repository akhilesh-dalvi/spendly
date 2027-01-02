/** The sign-in page, which then brings people back to where they are now. */
export function getSignInAddress() {
	const { pathname, search } = window.location;
	return `/sign-in?${new URLSearchParams({ redirect_url: `${pathname}${search}` })}`;
}
