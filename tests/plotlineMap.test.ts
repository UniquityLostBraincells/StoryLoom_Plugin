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

describe("buildPlotlineMap", () => {
	const known = ["a", "b", "c", "war"];

	it("draws each plotline from its first scene to its last", () => {
		const map = buildPlotlineMap(story([chapter(1, "A", undefined, known), chapter(2, "B", undefined, known), chapter(3, "A", undefined, known)], [plotline("A"), plotline("B")]));
		const a = map.lines.find((l) => l.key === "a")!;
		expect(a.cards.map((c) => c.chapter.number)).toEqual([1, 3]);
		expect(a.startX).toBe(a.cards[0].x);
		expect(a.endX).toBe(a.cards[1].x + CARD_W);
		// A runs 1 to 3 while B is in chapter 2, so they need two tracks.
		expect(map.lines.find((l) => l.key === "b")!.track).not.toBe(a.track);
	});

	it("gives every plotline its own row, earliest first, No plotline last", () => {
		const chapters = [chapter(1, null, undefined, known), chapter(2, "C", undefined, known), chapter(3, "A", undefined, known)];
		const map = buildPlotlineMap(story(chapters, [plotline("A"), plotline("C")]));
		const byTrack = [...map.lines].sort((x, y) => x.track - y.track).map((l) => l.name);
		expect(byTrack).toEqual(["C", "A", "No plotline"]);
		expect(map.height).toBeGreaterThanOrEqual(3 * TRACK_H);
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
