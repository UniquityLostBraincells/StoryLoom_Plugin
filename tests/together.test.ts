import { describe, expect, it } from "vitest";
import { findPairs, pairsOf } from "../src/model/together";
import type { Appearance, AppearanceHow, EntityType } from "../src/model/types";

const ap = (name: string, how: AppearanceHow[], type: EntityType = "character"): Appearance => ({
	key: `Characters/${name}.md`,
	name,
	path: `Characters/${name}.md`,
	type,
	how,
	mentions: how.includes("mention") ? 1 : 0,
});
const scene = (index: number, ...appearances: Appearance[]) => ({ index, appearances });

describe("findPairs", () => {
	it("counts shared scenes and scenes where both are there", () => {
		const pairs = findPairs([
			{ path: "c1.md", scenes: [scene(0, ap("Mira", ["pov"]), ap("Dorian", ["cast"])), scene(1, ap("Dorian", ["pov"]))] },
			{ path: "c2.md", scenes: [scene(0, ap("Mira", ["pov"]), ap("Dorian", ["mention"]))] },
		]);
		expect(pairs).toHaveLength(1);
		expect(pairs[0].a.name).toBe("Dorian");
		expect(pairs[0].b.name).toBe("Mira");
		expect(pairs[0].scenes).toEqual([
			{ chapterPath: "c1.md", sceneIndex: 0 },
			{ chapterPath: "c2.md", sceneIndex: 0 },
		]);
		expect(pairs[0].present).toBe(1);
	});

	it("makes every pair in a crowded scene, and ignores places", () => {
		const pairs = findPairs([
			{
				path: "c.md",
				scenes: [scene(0, ap("A", ["pov"]), ap("B", ["cast"]), ap("C", ["link"]), ap("Ashford", ["where"], "place"))],
			},
		]);
		expect(pairs.map((p) => `${p.a.name}-${p.b.name}`).sort()).toEqual(["A-B", "A-C", "B-C"]);
	});

	it("puts the most shared scenes first", () => {
		const pairs = findPairs([
			{ path: "c.md", scenes: [scene(0, ap("A", ["pov"]), ap("B", ["pov"])), scene(1, ap("C", ["pov"]), ap("D", ["pov"])), scene(2, ap("C", ["pov"]), ap("D", ["pov"]))] },
		]);
		expect(pairs.map((p) => [`${p.a.name}-${p.b.name}`, p.scenes.length])).toEqual([["C-D", 2], ["A-B", 1]]);
	});

	it("is empty when nobody shares a scene", () => {
		expect(findPairs([{ path: "c.md", scenes: [scene(0, ap("A", ["pov"]))] }])).toEqual([]);
	});

	it("pairsOf finds one character's pairs", () => {
		const pairs = findPairs([{ path: "c.md", scenes: [scene(0, ap("A", ["pov"]), ap("B", ["pov"]), ap("C", ["pov"]))] }]);
		expect(pairsOf(pairs, "Characters/B.md").map((x) => x.other.name).sort()).toEqual(["A", "C"]);
	});
});
