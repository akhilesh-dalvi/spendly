export function useConvexAuth() {
	return { isAuthenticated: false, isLoading: false };
}
export function useConvexConnectionState() {
	return { isWebSocketConnected: false };
}
const client = {
	watchQuery: () => {
		throw new Error("Anonymous fixture must not query a signed-in backend");
	},
};
export function useConvex() {
	return client;
}
