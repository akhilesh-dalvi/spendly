import { flushSync } from "react-dom";

const BAYER_SIZE = 8;
/** The size of one grain, in pixels. */
const GRAIN = 3;
const TILE_GRAINS = 64;
const TILE_SIZE = TILE_GRAINS * GRAIN;
/** How much of a grain's turn is chance, and not the dither pattern. */
const NOISE = 0.55;
/** The edge of the circle goes from nothing to solid in this many levels. */
const LEVELS = 8;
/** How far the edge reaches past the solid circle, relative to its size. */
const EDGE_REACH = 0.6;
const DURATION_MS = 800;
/** Not zero: browsers skip empty circles, and would show the grain everywhere. */
const START_RADIUS = 1;

interface Point {
	x: number;
	y: number;
}

let activeTransition: ViewTransition | undefined;
let grainTiles: Promise<string[]> | undefined;

/** The order in which an 8 × 8 Bayer matrix fills a dot, from 0 to 63. */
export function getBayerRank(column: number, row: number): number {
	let rank = 0;
	for (let bit = 1; bit < BAYER_SIZE; bit *= 2) {
		const right = Math.floor(column / bit) % 2;
		const down = Math.floor(row / bit) % 2;
		rank = rank * 4 + (right === down ? down : 3 - down);
	}
	return rank;
}

/** Every grain of a tile, in the order they appear: a dither with some noise. */
export function getGrainOrder(random = Math.random): Point[] {
	return Array.from({ length: TILE_GRAINS ** 2 }, (_, index) => {
		const x = index % TILE_GRAINS;
		const y = Math.floor(index / TILE_GRAINS);
		const dither = getBayerRank(x % BAYER_SIZE, y % BAYER_SIZE) / 64;
		return { turn: dither * (1 - NOISE) + random() * NOISE, x, y };
	}).sort((left, right) => left.turn - right.turn);
}

/** One tile for each level but the solid one, each with more grains. */
async function createGrainTiles(): Promise<string[]> {
	const canvas = document.createElement("canvas");
	canvas.width = TILE_SIZE;
	canvas.height = TILE_SIZE;
	const context = canvas.getContext("2d");
	if (!context) {
		throw new Error("Canvas is unavailable");
	}
	const grains = getGrainOrder();
	const tiles: string[] = [];
	const perLevel = grains.length / LEVELS;
	for (let level = 1; level < LEVELS; level += 1) {
		for (const { x, y } of grains.slice(
			(level - 1) * perLevel,
			level * perLevel
		)) {
			context.fillRect(x * GRAIN, y * GRAIN, GRAIN, GRAIN);
		}
		tiles.push(canvas.toDataURL());
	}
	// A tile that is still loading would leave a hole in the first frames.
	await Promise.all(
		tiles.map(async (source) => {
			const image = new Image();
			image.src = source;
			await image.decode();
		})
	);
	return tiles;
}

/**
 * A circle with a grainy edge as mask layers, from the top one down. Every level
 * has a circle, and shows its grains only there: the sparsest in the largest.
 */
export function getGrainyCircle(tiles: readonly string[], center: Point) {
	const width = Math.max(center.x, window.innerWidth - center.x);
	const height = Math.max(center.y, window.innerHeight - center.y);
	const solidRadius = Math.hypot(width, height);
	const images: string[] = [];
	const composites: string[] = [];
	const repeats: string[] = [];
	const from = { positions: [] as string[], sizes: [] as string[] };
	const to = { positions: [] as string[], sizes: [] as string[] };
	for (let level = 0; level < LEVELS; level += 1) {
		const reach = 1 - level / (LEVELS - 1);
		const radius = solidRadius * (1 + EDGE_REACH * reach);
		images.push("radial-gradient(circle closest-side, #000 100%, transparent)");
		composites.push("intersect");
		repeats.push("no-repeat");
		for (const [frame, size] of [
			[from, START_RADIUS],
			[to, radius],
		] as const) {
			frame.positions.push(`${center.x - size}px ${center.y - size}px`);
			frame.sizes.push(`${size * 2}px ${size * 2}px`);
		}
		const tile = tiles[level];
		if (tile) {
			images.push(`url("${tile}")`);
			composites.push("add");
			repeats.push("repeat");
			for (const frame of [from, to]) {
				frame.positions.push("0px 0px");
				frame.sizes.push(`${TILE_SIZE}px ${TILE_SIZE}px`);
			}
		}
	}
	return [from, to].map(({ positions, sizes }) => ({
		maskComposite: composites.join(", "),
		maskImage: images.join(", "),
		maskPosition: positions.join(", "),
		maskRepeat: repeats.join(", "),
		maskSize: sizes.join(", "),
	}));
}

const canAnimate = () =>
	"startViewTransition" in document &&
	CSS.supports("mask-composite", "intersect") &&
	!window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Draws the grain once. Without it, the theme still changes, but at once. */
async function getGrainTiles(): Promise<string[] | undefined> {
	grainTiles ??= createGrainTiles();
	try {
		return await grainTiles;
	} catch {
		// The caller changes the theme without the animation.
	}
}

/** Draws the grain ahead of a click, so that the click does not wait for it. */
export async function prepareThemeChange(): Promise<void> {
	if (canAnimate()) {
		await getGrainTiles();
	}
}

/** The page takes no clicks during a transition, so end it and pass them on. */
function passClicksOn(transition: ViewTransition, signal: AbortSignal) {
	document.documentElement.addEventListener(
		"click",
		async (event) => {
			if (event.target !== document.documentElement) {
				return;
			}
			transition.skipTransition();
			await transition.finished;
			const target = document.elementFromPoint(event.clientX, event.clientY);
			if (target instanceof HTMLElement) {
				target.click();
			}
		},
		{ signal }
	);
}

/**
 * Applies a theme in a grainy circle that grows from an element. Browsers that
 * cannot do that, and people who prefer less motion, get the theme at once.
 */
export async function applyFrom(
	origin: Element,
	apply: () => void
): Promise<void> {
	if (!canAnimate()) {
		apply();
		return;
	}
	const { height, left, top, width } = origin.getBoundingClientRect();
	const center = { x: left + width / 2, y: top + height / 2 };
	const tiles = await getGrainTiles();
	if (!tiles) {
		apply();
		return;
	}
	const root = document.documentElement;
	const transition = document.startViewTransition(() => flushSync(apply));
	const listening = new AbortController();
	activeTransition = transition;
	root.dataset.themeTransition = "";
	try {
		await transition.ready;
		passClicksOn(transition, listening.signal);
		root.animate(getGrainyCircle(tiles, center), {
			duration: DURATION_MS,
			easing: "cubic-bezier(0.4, 0, 0.6, 1)",
			fill: "both",
			pseudoElement: "::view-transition-new(root)",
		});
		await transition.finished;
	} catch {
		// Another click replaced this one, or the page is hidden. The theme is
		// applied either way.
	} finally {
		listening.abort();
		if (activeTransition === transition) {
			delete root.dataset.themeTransition;
		}
	}
}
