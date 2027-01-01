// biome-ignore-all lint/style/useFilenamingConvention: Convex module filenames use camelCase.

export const MAX_INLINE_TAG_NAMES = 20;
export const MAX_TAG_NAME_LENGTH = 100;

const unsafeTagName = /[\p{Cc}\p{Zl}\p{Zp}]/u;

export const tagNameKey = (name: string): string => name.trim().toLowerCase();

export const tagNameIssue = (raw: string) => {
	const name = raw.trim();
	if (unsafeTagName.test(raw)) {
		return "control";
	}
	if (!name) {
		return "empty";
	}
	return [...name].length > MAX_TAG_NAME_LENGTH ? "length" : null;
};
