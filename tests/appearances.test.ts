import { describe, expect, it } from "vitest";
import { buildMatcher, findAppearances, proseLines, type MatchableEntity } from "../src/model/appearances";
import { parseLinkOrText } from "../src/model/parser";
import type { LinkOrText } from "../src/model/types";

const ENTITIES: MatchableEntity[] = [
	{ path: "Characters/Mira.md", name: "Mira", type: "character", aliases: ["Mi"] },
	{ path: "Characters/Dorian.md", name: "Dorian", type: "character", aliases: ["Dor", "the Captain"] },
	{ path: "Characters/Old Brann.md", name: "Old Brann", type: "character", aliases: ["Brann"] },
	{ path: "Characters/X.md", name: "X", type: "character", aliases: [] },
	{ path: "Places/Ashford.md", name: "Ashford", type: "place", aliases: [] },
	{ path: "Places/Kestrel Pass.md", name: "Kestrel Pass", type: "place", aliases: [] },
	{ path: "Factions/The Guild.md", name: "The Guild", type: "faction", aliases: [] },
	{ path: "Lore/Ash.md", name: "Ash", type: "lore", aliases: [] },
];
const matcher = buildMatcher(ENTITIES);
const none = { pov: [] as LinkOrText[], cast: [] as LinkOrText[], where: null };
const link = (v: string) => parseLinkOrText(v)!;
const names = (text: string, fields = none) =>
	Object.fromEntries(findAppearances(fields, text, matcher).map((a) => [a.name, [a.how.join("+"), a.mentions]]));

describe("findAppearances: names in the text", () => {
	it("finds names and aliases as whole words, any case", () => {
		expect(names("mira saw the CAPTAIN. Dor nodded.")).toEqual({ Mira: ["mention", 1], Dorian: ["mention", 2] });
	});
	it("does not match inside other words", () => {
		expect(names("Admiral Dorset ate miracles in Ashfordshire.")).toEqual({});
	});
	it("matches possessives and punctuation", () => {
		expect(names("Mira's knife. (Dorian)")).toEqual({ Mira: ["mention", 1], Dorian: ["mention", 1] });
	});
	it("prefers the longest name", () => {
		expect(names("They reached Kestrel Pass and found Old Brann.")).toEqual({
			"Kestrel Pass": ["mention", 1],
			"Old Brann": ["mention", 1],
		});
		// "Ash" is its own lore note, but "Ashford" is a different word.
		expect(names("Ash fell on Ashford.")).toEqual({ Ash: ["mention", 1], Ashford: ["mention", 1] });
	});
	it("lets a name run over a line break", () => {
		expect(names("they met the\nCaptain")).toEqual({ Dorian: ["mention", 1] });
	});
	it("skips one-letter names", () => {
		expect(names("X marks the spot")).toEqual({});
	});
	it("finds factions and lore", () => {
		expect(names("The Guild sent word.")).toEqual({ "The Guild": ["mention", 1] });
	});
});

describe("findAppearances: links and fields", () => {
	it("counts links once, not also as names", () => {
		expect(names("[[Mira]] and [[Dorian|her brother]] and ![[Ashford]] and [[Characters/Old Brann#Past]]")).toEqual({
			Mira: ["link", 1],
			Dorian: ["link", 1],
			Ashford: ["link", 1],
			"Old Brann": ["link", 1],
		});
	});
	it("ignores links to notes that aren't entities", () => {
		expect(names("See [[04 The Market]].")).toEqual({});
	});
	it("puts POV, cast and place first and combines the ways", () => {
		const fields = { pov: [link("[[Mira]]")], cast: [link("[[Mira]]"), link("Brann")], where: link("[[Ashford]]") };
		expect(names("Dorian waved at Mira.", fields)).toEqual({
			Mira: ["pov+cast+mention", 1],
			"Old Brann": ["cast", 0],
			Ashford: ["where", 0],
			Dorian: ["mention", 1],
		});
	});
	it("keeps names with no note", () => {
		const a = findAppearances({ pov: [link("Sela")], cast: [], where: link("The Docks") }, "", matcher);
		expect(a.map((x) => [x.name, x.type, x.path, x.how[0]])).toEqual([
			["Sela", "character", null, "pov"],
			["The Docks", "place", null, "where"],
		]);
	});
});

describe("proseLines", () => {
	it("blanks frontmatter, scene breaks, comments and code, keeping line numbers", () => {
		const lines = [
			"---", "pov: Mira", "---",
			"Mira ran. %% Dorian %% Brann",
			"%% scene | pov: [[Dorian]] %%",
			"%% a comment",
			"Dorian inside it %%Ashford",
			"```", "Mira in code", "```",
			"use `Mira` here",
		];
		const out = proseLines(lines, 3);
		expect(out).toHaveLength(lines.length);
		expect(out.join("|")).toBe("|||Mira ran.  Brann|||Ashford||||use   here");
	});
});

describe("match_case", () => {
	const m = buildMatcher([
		{ path: "Characters/Hope.md", name: "Hope", type: "character", aliases: ["Little Hope"], matchCase: true },
		{ path: "Characters/Will.md", name: "Will", type: "character", aliases: [] },
	]);
	const found = (text: string) => findAppearances(none, text, m).map((a) => [a.name, a.mentions]);

	it("only counts the name with the same capitals", () => {
		expect(found("I hope so. Hope smiled. HOPE!")).toEqual([["Hope", 1]]);
		expect(found("they called her Little Hope, not little hope")).toEqual([["Hope", 1]]);
		expect(found("Hope's coat")).toEqual([["Hope", 1]]);
	});
	it("doesn't change notes without it", () => {
		expect(found("we will see")).toEqual([["Will", 1]]);
	});
	it("still counts links and fields in any case", () => {
		expect(found("[[hope]]")).toEqual([["Hope", 1]]);
		const a = findAppearances({ pov: [link("hope")], cast: [], where: null }, "", m);
		expect(a.map((x) => [x.name, x.how])).toEqual([["Hope", ["pov"]]]);
	});
});
