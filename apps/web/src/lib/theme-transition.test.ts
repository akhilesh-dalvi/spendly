// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	applyFrom,
	getBayerRank,
	getGrainOrder,
	getGrainyCircle,
} from "./theme-transition";

const animate = vi.fn();
const origin = document.createElement("button");

function stubTransition({
	finished = Promise.resolve(),
	ready = Promise.resolve(),
} = {}) {
	const skipTransition = vi.fn();
	const start = vi.fn((update: () => void) => {
		update();
		return { finished, ready, skipTransition };
	});
	Object.defineProperty(document, "startViewTransition", {
		configurable: true,
		value: start,
	});
	return { skipTransition, start };
}

beforeEach(() => {
	vi.stubGlobal("CSS", { supports: () => true });
	vi.stubGlobal("matchMedia", () => ({ matches: false }));
	document.documentElement.animate = animate;
	HTMLImageElement.prototype.decode = () => Promise.resolve();
	const canvas = HTMLCanvasElement.prototype;
	vi.spyOn(canvas, "getContext").mockReturnValue(
		// @ts-expect-error Only what draws the grain is needed here.
		{ fillRect: vi.fn() }
	);
	vi.spyOn(canvas, "toDataURL").mockReturnValue("data:,grain");
});

afterEach(() => {
	Reflect.deleteProperty(document, "startViewTransition");
	animate.mockReset();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe("grain", () => {
	it("ranks every dot of the dither matrix once", () => {
		const ranks = Array.from({ length: 64 }, (_, index) =>
			getBayerRank(index % 8, Math.floor(index / 8))
		);
		expect(new Set(ranks).size).toBe(64);
		expect(Math.min(...ranks)).toBe(0);
		expect(Math.max(...ranks)).toBe(63);
	});

	it("shows every grain of a tile once, in a noisy order", () => {
		const names = getGrainOrder().map(({ x, y }) => `${x},${y}`);
		expect(new Set(names).size).toBe(64 * 64);
		expect(names).not.toEqual(
			getGrainOrder(() => 0).map(({ x, y }) => `${x},${y}`)
		);
	});

	it("grows from the center until the solid circle covers the far corner", () => {
		vi.stubGlobal("innerWidth", 300);
		vi.stubGlobal("innerHeight", 400);
		const tiles = Array.from({ length: 7 }, () => "data:,grain");
		const [from, to] = getGrainyCircle(tiles, { x: 0, y: 0 });
		expect(from.maskPosition.startsWith("-1px -1px")).toBe(true);
		// An empty circle would be skipped, which flashes the grain everywhere.
		expect(from.maskSize).not.toContain("0px 0px");
		expect(from.maskSize.startsWith("2px 2px")).toBe(true);
		// The last circle is the solid one: 500 pixels from corner to corner.
		expect(to.maskSize.endsWith("1000px 1000px")).toBe(true);
		expect(to.maskPosition.endsWith("-500px -500px")).toBe(true);
	});
});

describe("theme change", () => {
	it("grows in the new theme and cleans up", async () => {
		stubTransition();
		const apply = vi.fn();
		await applyFrom(origin, apply);
		expect(apply).toHaveBeenCalledOnce();
		expect(animate).toHaveBeenCalledOnce();
		expect(document.documentElement.dataset.themeTransition).toBeUndefined();
	});

	it("applies at once without browser support", async () => {
		const apply = vi.fn();
		await applyFrom(origin, apply);
		expect(apply).toHaveBeenCalledOnce();
		expect(animate).not.toHaveBeenCalled();
	});

	it("applies at once for people who prefer less motion", async () => {
		vi.stubGlobal("matchMedia", () => ({ matches: true }));
		const { start } = stubTransition();
		const apply = vi.fn();
		await applyFrom(origin, apply);
		expect(apply).toHaveBeenCalledOnce();
		expect(start).not.toHaveBeenCalled();
	});

	it("keeps the theme when another click replaces the animation", async () => {
		stubTransition({ ready: Promise.reject(new Error("Skipped")) });
		const apply = vi.fn();
		await expect(applyFrom(origin, apply)).resolves.toBeUndefined();
		expect(apply).toHaveBeenCalledOnce();
		expect(animate).not.toHaveBeenCalled();
	});

	it("ends the animation for a click, and passes the click on", async () => {
		let finish: () => void = vi.fn();
		const { skipTransition } = stubTransition({
			finished: new Promise((resolve) => {
				finish = resolve;
			}),
		});
		skipTransition.mockImplementation(() => finish());
		const clicked = vi.fn();
		const button = document.createElement("button");
		button.addEventListener("click", clicked);
		document.elementFromPoint = () => button;
		const change = applyFrom(origin, vi.fn());
		await vi.waitFor(() => expect(animate).toHaveBeenCalledOnce());
		document.documentElement.click();
		await change;
		await vi.waitFor(() => expect(clicked).toHaveBeenCalledOnce());
		expect(skipTransition).toHaveBeenCalledOnce();
	});
});
