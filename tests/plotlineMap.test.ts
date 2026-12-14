import { describe, expect, it } from "vitest";
import { buildPlotlineMap, CARD_W, NONE_KEY, TRACK_H } from "../src/model/plotlineMap";
import { buildScenes, parseChapterFields } from "../src/model/parser";
import type { Chapter, Plotline, StorySnapshot } from "../src/model/types";

const plotline = (name: string, from: string[] = []): Plotline => ({
	path: `Plotlines/${name}.md`, name, key: name.toLowerCase(), aliases: [], color: null, from,
});

function chapter(n: number, plot: string | null, body = "Text.", known: string[]): Chapter {
	const path = `Chapters/${String(n).padStart(2, "0")} C${n}.md`;
	const fields = parseChapterFields({ chapter: n, ...(plot ? { plotline: plot } : {}) }, `${n} C${n}`);
	const scenes = buildScenes(path, fields, body).map((s) => {
		const key = s.plotline ? s.plotline.name.toLowerCase() : null;
		return { ...s, plotlineKey: key && known.includes(key) ? key : null };
	});
	return { path, basename: `C${n}`, ...fields, scenes, duplicateNumber: false, words: 0 };
}

function story(chapters: Chapter[], plotlines: Plotline[]): StorySnapshot {
	return { chapters, plotlines, entities: [], duplicateNumbers: [], words: 0, pairs: [], family: [], relationships: [], factions: [] };
}

const rows = (map: ReturnType<typeof buildPlotlineMap>) => [...map.lines].sort((x, y) => x.track - y.track).map((l) => l.name);

describe("buildPlotlineMap", () => {
	const known = ["a", "b", "c", "war"];
	const known2 = ["main", "b1", "b2", "b1a", "lone"];

	it("draws each plotline from its first scene to its last", () => {
		const map = buildPlotlineMap(story([chapter(1, "A", undefined, known), chapter(2, "B", undefined, known), chapter(3, "A", undefined, known)], [plotline("A"), plotline("B")]));
		const a = map.lines.find((l) => l.key === "a")!;
		expect(a.cards.map((c) => c.chapter.number)).toEqual([1, 3]);
		expect(a.startX).toBe(a.cards[0].x);
		expect(a.endX).toBe(a.cards[1].x + CARD_W);
		// A runs 1 to 3 while B is in chapter 2, so they need two tracks.
		expect(map.lines.find((l) => l.key === "b")!.track).not.toBe(a.track);
	});

	it("gives every plotline its own row around the main one, No plotline last", () => {
		const chapters = [chapter(1, null, undefined, known), chapter(2, "C", undefined, known), chapter(3, "A", undefined, known)];
		const map = buildPlotlineMap(story(chapters, [plotline("A"), plotline("C")]));
		// Tie on scenes: the earliest (C) is the main line; A goes above it.
		expect(rows(map)).toEqual(["A", "C", "No plotline"]);
		expect(map.lines.find((l) => l.isMain)!.name).toBe("C");
		expect(map.height).toBeGreaterThanOrEqual(3 * TRACK_H);
	});

	it("puts the main plotline in the middle, with branches next to what they branch from", () => {
		// Main has the most scenes. B1 and B2 branch off Main; B1a branches off B1. Lone is unlinked.
		const chapters = [
			chapter(1, "Main", undefined, known2), chapter(2, "Main", undefined, known2), chapter(3, "B1", undefined, known2),
			chapter(4, "B2", undefined, known2), chapter(5, "B1a", undefined, known2), chapter(6, "Lone", undefined, known2),
		];
		const plotlines = [plotline("Main"), plotline("B1", ["Main"]), plotline("B2", ["Main"]), plotline("B1a", ["B1"]), plotline("Lone")];
		const map = buildPlotlineMap(story(chapters, plotlines));
		// Groups: [B1, B1a] above (outward), [B2] below, then [Lone] below (fewer rows there).
		expect(rows(map)).toEqual(["B1a", "B1", "Main", "B2", "Lone"]);
	});

	it("uses the chosen main plotline, else the one with the most scenes", () => {
		const chapters = [chapter(1, "A", undefined, known), chapter(2, "B", undefined, known), chapter(3, "B", undefined, known)];
		const plotlines = [plotline("A"), plotline("B")];
		expect(buildPlotlineMap(story(chapters, plotlines)).lines.find((l) => l.isMain)!.name).toBe("B");
		const chosen = buildPlotlineMap(story(chapters, plotlines), undefined, { mainPath: "Plotlines/A.md" });
		expect(chosen.lines.find((l) => l.isMain)!.name).toBe("A");
		// A chosen plotline with no scenes falls back to the most scenes.
		const gone = buildPlotlineMap(story(chapters, plotlines), undefined, { mainPath: "Plotlines/Missing.md" });
		expect(gone.lines.find((l) => l.isMain)!.name).toBe("B");
	});

	it("joins merged plotlines with connections, and the child takes a parent's track", () => {
		const chapters = [chapter(1, "A", undefined, known), chapter(2, "B", undefined, known), chapter(3, "War", undefined, known)];
		const map = buildPlotlineMap(story(chapters, [plotline("A"), plotline("B"), plotline("War", ["A", "B"])]));
		const war = map.lines.find((l) => l.key === "war")!;
		expect(war.parents.sort()).toEqual(["a", "b"]);
		expect(map.connections.map((c) => `${c.from}->${c.to}`).sort()).toEqual(["a->war", "b->war"]);
		const parentTracks = war.parents.map((k) => map.lines.find((l) => l.key === k)!.track);
		expect(parentTracks).not.toContain(war.track);
	});

	it("gives unknown plotlines their own line, and lists plotlines with no scenes", () => {
		const map = buildPlotlineMap(story([chapter(1, "Ghost", undefined, known), chapter(2, null, undefined, known)], [plotline("A")]));
		expect(map.lines.map((l) => l.kind).sort()).toEqual(["none", "unknown"]);
		expect(map.lines.find((l) => l.kind === "unknown")!.name).toBe("Ghost");
		expect(map.lines.some((l) => l.key === NONE_KEY)).toBe(true);
		expect(map.unused.map((p) => p.name)).toEqual(["A"]);
	});

	it("widens a chapter when one plotline has several scenes in it", () => {
		const body = "One.\n\n%% scene | title: Two %%\n\nTwo.";
		const map = buildPlotlineMap(story([chapter(1, "A", body, known), chapter(2, "A", undefined, known)], [plotline("A")]));
		const [c1, c2] = map.columns;
		expect(c1.width).toBe(2 * c2.width);
		const xs = map.lines[0].cards.map((c) => c.x);
		expect(xs).toEqual([...xs].sort((a, b) => a - b));
	});

	it("ignores a plotline that continues from itself or from nothing drawn", () => {
		const map = buildPlotlineMap(story([chapter(1, "A", undefined, known)], [plotline("A", ["A", "Missing"])]));
		expect(map.lines[0].parents).toEqual([]);
		expect(map.connections).toEqual([]);
	});
});

import { centreOffset } from "../src/model/plotlineMap";

describe("centreOffset", () => {
	it("moves a short map down so the main line is in the middle", () => {
		// Main line at 300 in a 600-tall map, 1000-tall view: move 200 down.
		expect(centreOffset(300, 600, 1000)).toBe(200);
	});
	it("never pushes the bottom out of view", () => {
		// Main line near the top of a 900-tall map: at most 100 of room.
		expect(centreOffset(50, 900, 1000)).toBe(100);
	});
	it("doesn't move a main line that's already below the middle, or a tall map", () => {
		expect(centreOffset(800, 900, 1000)).toBe(0);
		expect(centreOffset(300, 1200, 1000)).toBe(0);
	});
});
