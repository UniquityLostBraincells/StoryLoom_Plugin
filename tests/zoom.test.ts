import { describe, expect, it } from "vitest";
import { anchoredScroll, clampZoom, fitZoom, MAX_ZOOM, MIN_ZOOM, stepZoom, zoomLabel } from "../src/model/zoom";

describe("zoom", () => {
	it("clamps to the allowed range", () => {
		expect(clampZoom(0.01)).toBe(MIN_ZOOM);
		expect(clampZoom(9)).toBe(MAX_ZOOM);
		expect(clampZoom(NaN)).toBe(1);
		expect(clampZoom(0.7)).toBe(0.7);
	});
	it("steps in and out through the levels", () => {
		expect(stepZoom(1, -1)).toBe(0.8);
		expect(stepZoom(1, 1)).toBe(1.25);
		expect(stepZoom(0.72, -1)).toBe(0.65);
		expect(stepZoom(0.72, 1)).toBe(0.8);
		expect(stepZoom(MIN_ZOOM, -1)).toBe(MIN_ZOOM);
		expect(stepZoom(MAX_ZOOM, 1)).toBe(MAX_ZOOM);
	});
	it("fits the whole map, never above 100%", () => {
		expect(fitZoom(4000, 600, 1000, 800)).toBe(0.25);
		expect(fitZoom(500, 300, 1000, 800)).toBe(1);
		expect(fitZoom(100000, 500, 1000, 800)).toBe(MIN_ZOOM);
	});
	it("keeps the point under the pointer still", () => {
		// Map x 600 is under the pointer (scroll 400 + offset 200) at 100%; at 50% it is at 300.
		expect(anchoredScroll(400, 200, 1, 0.5)).toBe(100);
		// With a 34px header in front that doesn't scale.
		expect(anchoredScroll(0, 134, 1, 2, 34)).toBe(100);
		expect(anchoredScroll(0, 100, 1, 0.5)).toBe(0);
	});
	it("labels", () => {
		expect(zoomLabel(0.654)).toBe("65%");
	});
});

import { buildPlotlineMap, DEFAULT_METRICS } from "../src/model/plotlineMap";
import { metricsForZoom, COMPACT } from "../src/model/zoom";

describe("metricsForZoom", () => {
	it("is the normal board at 100%", () => {
		const { cardWidthFor: _a, columnMin: _b, ...base } = DEFAULT_METRICS;
		expect(metricsForZoom(1)).toEqual(base);
	});
	it("shrinks evenly above the compact level", () => {
		const m = metricsForZoom(0.8);
		expect(m.cardW).toBeCloseTo(168);
		expect(m.cardH).toBeCloseTo(92.8);
	});
	it("uses one-line cards when far out", () => {
		const m = metricsForZoom(0.3);
		expect(m.cardH).toBe(COMPACT.cardH);
		expect(m.gapX).toBe(36);
	});
});

describe("buildPlotlineMap with sizes", () => {
	const fields = { number: 1, title: "A", status: "draft" as const, plotline: null, pov: [], cast: [], where: null };
	const scene = (path: string) => ({ chapterPath: path, index: 0, line: 0, title: null, summary: null, plotline: null, plotlineKey: null, pov: [], cast: [], where: null, status: "draft" as const, appearances: [], words: 0 });
	const ch = (n: number) => {
		const path = `C${n}.md`;
		return { path, basename: `C${n}`, ...fields, number: n, scenes: [scene(path)], duplicateNumber: false, words: 0 };
	};
	const snap = { chapters: [ch(1), ch(2)], plotlines: [], entities: [], duplicateNumbers: [], words: 0, pairs: [], family: [], relationships: [], factions: [] };

	it("widens cards and columns where asked, without overlaps", () => {
		const map = buildPlotlineMap(snap, {
			...metricsForZoom(0.3),
			cardWidthFor: new Map([["C1.md", 300]]),
			columnMin: new Map([["C2.md", 500]]),
		});
		const [c1, c2] = map.columns;
		expect(c1.width).toBe(300 + 36);
		expect(c2.width).toBe(500);
		const cards = map.lines[0].cards;
		expect(cards[0].w).toBe(300);
		expect(cards[0].x + cards[0].w).toBeLessThanOrEqual(c2.x);
		// The narrow card sits in the middle of its wide column.
		expect(cards[1].x + cards[1].w / 2).toBeCloseTo(c2.x + c2.width / 2);
		expect(map.height).toBe(20 * 2 + COMPACT.labelH + COMPACT.cardH + COMPACT.trackGap);
	});
});

import { fitZoomBy } from "../src/model/zoom";

describe("fitZoomBy", () => {
	it("finds the biggest zoom that fits", () => {
		const z = fitZoomBy((z) => ({ width: 2000 * z + 100, height: 300 }), 1000, 800);
		expect(z).toBeLessThanOrEqual(0.45);
		expect(z).toBeGreaterThan(0.44);
	});
	it("never goes above 100% or below the minimum", () => {
		expect(fitZoomBy(() => ({ width: 10, height: 10 }), 1000, 800)).toBe(1);
		expect(fitZoomBy(() => ({ width: 1e9, height: 10 }), 1000, 800)).toBe(0.15);
	});
});
