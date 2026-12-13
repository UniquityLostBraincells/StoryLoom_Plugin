import { describe, expect, it } from "vitest";
import { buildGraph, edgeWidth, layoutGraph, nodeRadius } from "../src/model/graph";
import type { Appearance } from "../src/model/types";

const ap = (name: string, how: Appearance["how"], path: string | null = `Characters/${name}.md`): Appearance => ({
	key: path ?? `name:character:${name.toLowerCase()}`,
	name,
	path,
	type: "character",
	how,
	mentions: 0,
});

describe("buildGraph", () => {
	const graph = buildGraph({
		chapters: [{ scenes: [{ appearances: [ap("Mira", ["pov"]), ap("Sela", ["cast"], null)] }, { appearances: [ap("Mira", ["pov"])] }] }],
		entities: [
			{ path: "Characters/Mira.md", name: "Mira", type: "character", frontmatter: {} },
			{ path: "Characters/Dorian.md", name: "Dorian", type: "character", frontmatter: {} },
			{ path: "Places/Ashford.md", name: "Ashford", type: "place", frontmatter: {} },
			{ path: "Factions/G.md", name: "G", type: "faction", frontmatter: { color: "#123456" } },
		],
		pairs: [],
		family: [
			{
				from: { key: "Characters/Dorian.md", name: "Dorian", path: "Characters/Dorian.md" },
				to: { key: "Characters/Mira.md", name: "Mira", path: "Characters/Mira.md" },
				label: "sister",
				opposite: "sibling",
				group: "sibling",
			},
		],
		factions: [
			{ key: "Factions/G.md", name: "G", path: "Factions/G.md", members: [{ member: { key: "Characters/Mira.md", name: "Mira", path: "Characters/Mira.md" }, leader: true }] },
			{ key: "name:faction:riders", name: "Riders", path: null, members: [] },
		],
	});

	it("has a dot per character, including names with no note, and no places", () => {
		expect(graph.nodes.map((n) => [n.name, n.scenes, n.path === null])).toEqual([
			["Dorian", 0, false],
			["Mira", 2, false],
			["Sela", 1, true],
		]);
	});
	it("marks faction members and leaders", () => {
		const mira = graph.nodes.find((n) => n.name === "Mira")!;
		expect(mira.factions).toEqual(["Factions/G.md"]);
		expect(mira.leads).toEqual(["Factions/G.md"]);
	});
	it("uses a faction's own color, then palette colors", () => {
		expect(graph.factions.map((f) => f.color)).toEqual(["#123456", "#e5484d"]);
	});
	it("keeps family ties", () => {
		expect(graph.familyEdges).toEqual([{ from: "Characters/Dorian.md", to: "Characters/Mira.md", label: "sister", opposite: "sibling" }]);
	});
});

describe("sizes", () => {
	it("grows slowly and stops", () => {
		expect(nodeRadius(0)).toBe(10);
		expect(nodeRadius(4)).toBeGreaterThan(nodeRadius(1));
		expect(nodeRadius(1000)).toBe(26);
		expect(edgeWidth(1)).toBeCloseTo(2.6);
		expect(edgeWidth(1000)).toBe(9);
	});
});

describe("layoutGraph", () => {
	const keys = ["a", "b", "c", "d"];
	const links = [{ a: "a", b: "b", weight: 1 }, { a: "c", b: "d", weight: 1 }];

	it("is the same every time", () => {
		expect([...layoutGraph(keys, links)]).toEqual([...layoutGraph(keys, links)]);
	});
	it("keeps dots apart and linked dots closer than unlinked ones", () => {
		const pos = layoutGraph(keys, links);
		const d = (x: string, y: string) => Math.hypot(pos.get(x)!.x - pos.get(y)!.x, pos.get(x)!.y - pos.get(y)!.y);
		for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) expect(d(keys[i], keys[j])).toBeGreaterThan(40);
		expect(d("a", "b")).toBeLessThan(d("a", "c"));
	});
	it("never moves hand-placed dots", () => {
		const fixed = new Map([["a", { x: 500, y: -300 }]]);
		expect(layoutGraph(keys, links, { fixed }).get("a")).toEqual({ x: 500, y: -300 });
	});
	it("handles one dot and dots starting on top of each other", () => {
		expect(layoutGraph(["solo"]).size).toBe(1);
		const start = new Map([["a", { x: 0, y: 0 }], ["b", { x: 0, y: 0 }]]);
		const pos = layoutGraph(["a", "b"], [], { start });
		expect(Math.hypot(pos.get("a")!.x - pos.get("b")!.x, pos.get("a")!.y - pos.get("b")!.y)).toBeGreaterThan(40);
	});
});
