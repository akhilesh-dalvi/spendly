import { shouldUseStaticPrompts } from "../input/accessible-prompts.js";
import type { OutputWriter } from "../runtime.js";
import { CLI_VERSION } from "../version.js";

const ANSI_BOLD = "\u001b[1m";
const ANSI_DIM = "\u001b[2m";
const ANSI_RESET = "\u001b[0m";

const COMPACT_DESCRIPTION =
	"Track and manage Spendly data from the command line";
const TAGLINE = "Track spending from your terminal";
const DOCS_URL = "https://spendly.akhileshdalvi.com/docs/cli";
// Full URLs, because many terminals only make links with a scheme clickable.
const LINK_LINES = [
	"https://spendly.akhileshdalvi.com/dashboard",
	DOCS_URL,
] as const;

const WORDMARK_LINES = [
	"   ____                 ____",
	"  / __/__  ___ ___  ___/ / /_ __",
	" _\\ \\/ _ \\/ -_) _ \\/ _  / / // /",
	"/___/ .__/\\__/_//_/\\_,_/_/\\_, /",
	"   /_/                   /___/",
] as const;

const WORDMARK_GAP = 3;
const DETAILS_COLUMN =
	Math.max(...WORDMARK_LINES.map((line) => line.length)) + WORDMARK_GAP;
const MIN_STACKED_COLUMNS = Math.max(
	...[...WORDMARK_LINES, TAGLINE, ...LINK_LINES].map((line) => line.length)
);

interface StyledSegment {
	code?: string;
	text: string;
}

// One entry per wordmark row, so the details sit beside the letters.
const DETAIL_LINES: readonly (readonly StyledSegment[])[] = [
	[
		{ code: ANSI_BOLD, text: "Spendly CLI" },
		{ text: " " },
		{ code: ANSI_DIM, text: `v${CLI_VERSION}` },
	],
	[{ text: TAGLINE }],
	[{ code: ANSI_DIM, text: "spendly --help for all commands" }],
	...LINK_LINES.map((text) => [{ code: ANSI_DIM, text }]),
];

const MIN_SIDE_BY_SIDE_COLUMNS =
	DETAILS_COLUMN +
	Math.max(
		...DETAIL_LINES.map(
			(segments) => segments.map(({ text }) => text).join("").length
		)
	);

const styleText = (
	text: string,
	code: string | undefined,
	color: boolean
): string => (color && code ? `${code}${text}${ANSI_RESET}` : text);

const renderSideBySide = (color: boolean): string =>
	WORDMARK_LINES.map((line, index) => {
		const details = (DETAIL_LINES[index] ?? [])
			.map(({ code, text }) => styleText(text, code, color))
			.join("");
		const wordmark = styleText(line, ANSI_BOLD, color);
		return `${wordmark}${" ".repeat(DETAILS_COLUMN - line.length)}${details}`;
	}).join("\n");

const renderStacked = (color: boolean): string =>
	[
		...WORDMARK_LINES.map((line) => styleText(line, ANSI_BOLD, color)),
		"",
		TAGLINE,
		...LINK_LINES.map((line) => styleText(line, ANSI_DIM, color)),
	].join("\n");

const renderCompact = (color: boolean): string =>
	[
		`${styleText("Spendly CLI", ANSI_BOLD, color)} - ${COMPACT_DESCRIPTION}`,
		styleText(`Docs: ${DOCS_URL}`, ANSI_DIM, color),
	].join("\n");

export interface StartupBannerOptions {
	accessible: boolean;
	color: boolean;
	columns?: number;
	environment: NodeJS.ProcessEnv;
}

export const renderStartupBanner = (options: StartupBannerOptions): string => {
	const { accessible, color, environment } = options;
	const columns = options.columns ?? Number.POSITIVE_INFINITY;
	if (shouldUseStaticPrompts(accessible, environment.TERM)) {
		// Static prompts emit no escape sequences, so the banner must not either.
		return `${renderCompact(false)}\n\n`;
	}
	if (columns < MIN_STACKED_COLUMNS) {
		return `${renderCompact(color)}\n\n`;
	}
	const banner =
		columns < MIN_SIDE_BY_SIDE_COLUMNS
			? renderStacked(color)
			: renderSideBySide(color);
	return `\n${banner}\n\n`;
};

export const writeStartupBanner = (
	options: Omit<StartupBannerOptions, "columns"> & { output: OutputWriter }
): void => {
	options.output.write(
		renderStartupBanner({
			accessible: options.accessible,
			color: options.color,
			columns: options.output.columns,
			environment: options.environment,
		})
	);
};
