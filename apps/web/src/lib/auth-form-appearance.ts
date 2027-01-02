/** Fits Clerk's forms into the page, without a box of their own. */
export const authFormAppearance = {
	elements: {
		card: "bg-transparent px-1 py-0 shadow-none",
		// Clerk's "Last used" label sticks out of its button, and would be cut off.
		cardBox:
			"w-full max-w-none overflow-visible rounded-none border-0 shadow-none!",
		footer: "bg-none bg-transparent",
		formButtonPrimary: "h-10",
		// Phones zoom in on fields with text smaller than this.
		formFieldInput: "h-10 max-h-10 text-base md:text-sm",
		// Names are optional, and people can add one later in their profile.
		formFieldRow__name: "hidden",
		rootBox: "w-full",
		socialButtonsBlockButton: "h-10",
	},
	// As big as the text in the app; Clerk's is a little smaller.
	variables: { fontSize: "0.875rem" },
};
