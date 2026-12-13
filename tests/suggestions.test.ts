import { describe, expect, it } from "vitest";
import { addRelationship, cleanLabel, findSuggestions, suggestionId } from "../src/model/suggestions";
import { findRelationships, familyOf } from "../src/model/relations";
import type { CharacterPair, PairMember } from "../src/model/types";

const m = (name: string, hasNote = true): PairMember => ({
	key: hasNote ? `Characters/${name}.md` : `name:character:${name.toLowerCase()}`,
	name,
	path: hasNote ? `Characters/${name}.md` : null,
});
const pair = (a: PairMember, b: PairMember, present: number, scenes = present): CharacterPair => ({
	a,
	b,
	present,
	scenes: Array.from({ length: scenes }, (_, i) => ({ chapterPath: "c.md", sceneIndex: i })),
});
const tie = (from: PairMember, to: PairMember) => ({ from, to, label: "sister", opposite: "sibling", group: "sibling" });

describe("findSuggestions", () => {
	const [mira, sela, dorian, ghost, nobody] = [m("Mira"), m("Sela"), m("Dorian"), m("Ghost", false), m("Nobody", false)];
	const pairs = [pair(mira, sela, 4), pair(dorian, mira, 5), pair(dorian, sela, 2, 9), pair(ghost, mira, 3), pair(ghost, nobody, 7)];

	it("suggests pairs both there in enough scenes, most first", () => {
		const s = findSuggestions(pairs, [], 3, []);
		expect(s.map((x) => `${x.a.name}-${x.b.name}`)).toEqual(["Dorian-Mira", "Mira-Sela", "Ghost-Mira"]);
	});
	it("skips pairs already tied, either way round", () => {
		expect(findSuggestions(pairs, [tie(mira, dorian)], 3, []).map((x) => x.a.name)).toEqual(["Mira", "Ghost"]);
	});
	it("skips dismissed pairs", () => {
		const id = suggestionId(sela.key, mira.key);
		expect(findSuggestions(pairs, [], 3, [id]).map((x) => x.b.name)).toEqual(["Mira", "Mira"]);
	});
	it("uses the threshold, and never suggests below 1", () => {
		expect(findSuggestions(pairs, [], 5, [])).toHaveLength(1);
		expect(findSuggestions([pair(mira, sela, 0, 3)], [], 0, [])).toEqual([]);
	});
	it("needs at least one note to save in", () => {
		expect(findSuggestions(pairs, [], 1, []).some((x) => x.a.name === "Ghost" && x.b.name === "Nobody")).toBe(false);
	});
});

describe("addRelationship", () => {
	it("starts a list", () => {
		expect(addRelationship(undefined, "friend", "Sela")).toEqual(["friend: [[Sela]]"]);
		expect(addRelationship("", "friend", "Sela")).toEqual(["friend: [[Sela]]"]);
	});
	it("adds to a list or a single line", () => {
		expect(addRelationship(["rival: [[Dorian]]"], "friend", "Sela")).toEqual(["rival: [[Dorian]]", "friend: [[Sela]]"]);
		expect(addRelationship("rival: [[Dorian]]", "friend", "Sela")).toEqual(["rival: [[Dorian]]", "friend: [[Sela]]"]);
	});
	it("adds to a map, under the same label if there is one", () => {
		expect(addRelationship({ rival: "[[Dorian]]" }, "friend", "Sela")).toEqual({ rival: "[[Dorian]]", friend: "[[Sela]]" });
		expect(addRelationship({ friend: "[[Dorian]]" }, "friend", "Sela")).toEqual({ friend: ["[[Dorian]]", "[[Sela]]"] });
	});
	it("cleans labels", () => {
		expect(cleanLabel("  old: [friend]\n ")).toBe("old friend");
	});
	it("writes something the relationship reader understands", () => {
		const value = addRelationship(undefined, "mentor", "Sela");
		const ties = findRelationships([
			{ path: "Characters/Mira.md", name: "Mira", type: "character", aliases: [], frontmatter: { relationships: value } },
			{ path: "Characters/Sela.md", name: "Sela", type: "character", aliases: [], frontmatter: {} },
		]);
		expect(ties.map((t) => [t.from.name, t.label, t.to.name, t.opposite])).toEqual([["Mira", "mentor", "Sela", "student"]]);
		expect(familyOf(ties, "Characters/Sela.md").map((v) => [v.other.name, v.label])).toEqual([["Mira", "student"]]);
	});
});
