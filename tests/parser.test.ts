import { describe, expect, it } from "vitest";
import {
	buildScenes,
	findBodyStartLine,
	findSceneBreaks,
	findSummaryBlock,
	parseChapterFields,
	parseChapterFileName,
	parseLinkList,
	parseLinkOrText,
	parseSceneBreakLine,
	splitLines,
} from "../src/model/parser";

describe("parseLinkOrText", () => {
	it("reads plain text", () => {
		expect(parseLinkOrText("The Rebellion")).toEqual({ name: "The Rebellion", isLink: false, target: "The Rebellion" });
	});
	it("reads a quoted wikilink", () => {
		expect(parseLinkOrText("[[Mira]]")).toEqual({ name: "Mira", isLink: true, target: "Mira" });
	});
	it("reads an unquoted wikilink (YAML nested list)", () => {
		expect(parseLinkOrText([["Mira"]])).toEqual({ name: "Mira", isLink: true, target: "Mira" });
	});
	it("drops folder, alias and heading", () => {
		expect(parseLinkOrText("[[Characters/Mira|the girl]]")?.name).toBe("Mira");
		expect(parseLinkOrText("[[Mira#Early life]]")?.name).toBe("Mira");
	});
	it("returns null for empty or odd values", () => {
		for (const v of [undefined, null, "", "   ", [], {}, true, "[[]]"]) {
			expect(parseLinkOrText(v)).toBeNull();
		}
	});
});

describe("parseChapterFileName", () => {
	it("splits number and title", () => {
		expect(parseChapterFileName("07 The Market")).toEqual({ number: 7, title: "The Market" });
		expect(parseChapterFileName("112 - Finale")).toEqual({ number: 112, title: "Finale" });
	});
	it("handles names without a number", () => {
		expect(parseChapterFileName("Prologue")).toEqual({ number: null, title: "Prologue" });
	});
});

describe("parseChapterFields", () => {
	it("reads full frontmatter", () => {
		const f = parseChapterFields(
			{ chapter: 7, title: "The Market", plotline: "The Rebellion", pov: "[[Mira]]", where: "[[Ashford]]", status: "Draft" },
			"07 The Market"
		);
		expect(f.number).toBe(7);
		expect(f.title).toBe("The Market");
		expect(f.status).toBe("draft");
		expect(f.plotline?.name).toBe("The Rebellion");
		expect(f.pov?.[0]?.name).toBe("Mira");
		expect(f.where?.name).toBe("Ashford");
	});
	it("falls back to the file name and defaults", () => {
		const f = parseChapterFields(null, "03 Into the Woods");
		expect(f).toEqual({ number: 3, title: "Into the Woods", status: "idea", plotline: null, pov: [], cast: [], where: null, interlude: false });
	});
	it("accepts a chapter number written as text, ignores junk", () => {
		expect(parseChapterFields({ chapter: "12" }, "x").number).toBe(12);
		expect(parseChapterFields({ chapter: "twelve" }, "Untitled").number).toBeNull();
		expect(parseChapterFields({ chapter: 2.5 }, "Untitled").number).toBeNull();
		expect(parseChapterFields({ status: "finished" }, "x").status).toBe("idea");
	});
});

describe("parseSceneBreakLine", () => {
	it("returns null for ordinary lines", () => {
		expect(parseSceneBreakLine("Mira pushed through the crowd.")).toBeNull();
		expect(parseSceneBreakLine("%% just a comment %%")).toBeNull();
		expect(parseSceneBreakLine("%% scenery notes %%")).toBeNull();
	});
	it("reads a bare scene break", () => {
		expect(parseSceneBreakLine("%% scene %%")).toEqual({});
	});
	it("reads all supported keys", () => {
		const o = parseSceneBreakLine("%% scene | plotline: The Northern Front | pov: [[Dorian]] | where: Keep | title: Cold Watch %%");
		expect(o?.plotline?.name).toBe("The Northern Front");
		expect(o?.pov).toEqual([{ name: "Dorian", isLink: true, target: "Dorian" }]);
		expect(o?.where?.name).toBe("Keep");
		expect(o?.title).toBe("Cold Watch");
	});
	it("tolerates spacing, case and unknown keys", () => {
		const o = parseSceneBreakLine("   %%SCENE|POV:Mira|mood: grim|  title :  Dawn  %%  ");
		expect(o).toEqual({ pov: [{ name: "Mira", isLink: false, target: "Mira" }], title: "Dawn" });
	});
	it("keeps commas and link aliases inside values", () => {
		const o = parseSceneBreakLine("%% scene | title: Rain, then fire | pov: [[Mira|the girl]] %%");
		expect(o?.title).toBe("Rain, then fire");
		expect(o?.pov?.[0]?.name).toBe("Mira");
	});
	it("treats malformed lines as a break with no overrides", () => {
		expect(parseSceneBreakLine("%% scene | pov: Mira")).toEqual({});
		expect(parseSceneBreakLine("%% scene | pov Mira %%")).toEqual({});
		expect(parseSceneBreakLine("%% scene | pov: %%")).toEqual({});
		expect(parseSceneBreakLine("%% scene | pov: Mira %% trailing")).toEqual({});
	});
});

describe("findBodyStartLine", () => {
	it("skips frontmatter", () => {
		expect(findBodyStartLine(["---", "chapter: 1", "---", "Text"])).toBe(3);
	});
	it("is 0 with no or unclosed frontmatter", () => {
		expect(findBodyStartLine(["Text"])).toBe(0);
		expect(findBodyStartLine(["---", "chapter: 1"])).toBe(0);
	});
});

const CHAPTER = [
	"---", //                                                0
	"chapter: 7", //                                         1
	"title: The Market", //                                  2
	"plotline: The Rebellion", //                            3
	'pov: "[[Mira]]"', //                                    4
	"---", //                                                5
	"", //                                                   6
	"Mira pushed through the market crowd...", //            7
	"", //                                                   8
	"%% scene | plotline: The Northern Front | pov: [[Dorian]] %%", // 9
	"", //                                                   10
	"Three hundred miles north, Dorian...", //               11
	"```", //                                                12
	"%% scene | title: not a real break %%", //              13
	"```", //                                                14
	"%% scene | title: Back home %%", //                     15
	"Mira again.", //                                        16
].join("\r\n");

const FIELDS = parseChapterFields(
	{ chapter: 7, title: "The Market", plotline: "The Rebellion", pov: "[[Mira]]", status: "draft" },
	"07 The Market"
);

describe("findSceneBreaks", () => {
	it("finds breaks with file line numbers and skips code blocks", () => {
		const breaks = findSceneBreaks(CHAPTER);
		expect(breaks.map((b) => b.line)).toEqual([9, 15]);
	});
	it("ignores scene-like lines inside frontmatter", () => {
		expect(findSceneBreaks("---\nnote: \"%% scene %%\"\n---\nText")).toEqual([]);
	});
});

describe("buildScenes", () => {
	it("makes one scene for a chapter with no breaks", () => {
		const scenes = buildScenes("c.md", FIELDS, "---\nchapter: 7\n---\nJust text.");
		expect(scenes).toHaveLength(1);
		expect(scenes[0]).toMatchObject({ index: 0, line: 3, title: null, status: "draft" });
		expect(scenes[0].plotline?.name).toBe("The Rebellion");
	});
	it("makes one scene for an empty chapter", () => {
		expect(buildScenes("c.md", FIELDS, "")).toHaveLength(1);
	});
	it("inherits chapter fields and applies overrides", () => {
		const scenes = buildScenes("c.md", FIELDS, CHAPTER);
		expect(scenes).toHaveLength(3);

		expect(scenes[0]).toMatchObject({ index: 0, line: 6, title: null });
		expect(scenes[0].plotline?.name).toBe("The Rebellion");
		expect(scenes[0].pov?.[0]?.name).toBe("Mira");

		expect(scenes[1]).toMatchObject({ index: 1, line: 9, title: null });
		expect(scenes[1].plotline?.name).toBe("The Northern Front");
		expect(scenes[1].pov?.[0]?.name).toBe("Dorian");

		// Scene 2 inherits from the chapter, not from scene 1.
		expect(scenes[2]).toMatchObject({ index: 2, line: 15, title: "Back home" });
		expect(scenes[2].plotline?.name).toBe("The Rebellion");
		expect(scenes[2].pov?.[0]?.name).toBe("Mira");
	});
	it("drops an empty opening scene when the chapter starts with a break", () => {
		const text = "---\nchapter: 1\n---\n\n%% scene | title: First %%\nText";
		const scenes = buildScenes("c.md", FIELDS, text);
		expect(scenes).toHaveLength(1);
		expect(scenes[0]).toMatchObject({ index: 0, line: 4, title: "First" });
	});
	it("never throws on garbage", () => {
		const junk = ["%%", "%% scene |||| %%", "%% scene | : | :: %%", "```", "%% scene"].join("\n");
		expect(() => buildScenes("c.md", FIELDS, junk)).not.toThrow();
		expect(splitLines("a\r\nb\nc")).toEqual(["a", "b", "c"]);
	});
});

describe("multiple POVs and summaries", () => {
	it("reads pov as one value, a YAML list, or unquoted links", () => {
		expect(parseLinkList("[[Mira]]").map((p) => p.name)).toEqual(["Mira"]);
		expect(parseLinkList(["[[Mira]]", "Dorian"]).map((p) => p.name)).toEqual(["Mira", "Dorian"]);
		// pov: [[Mira]]  (unquoted) → [["Mira"]]
		expect(parseLinkList([["Mira"]])).toEqual([{ name: "Mira", isLink: true, target: "Mira" }]);
		// pov:\n  - [[Mira]]\n  - [[Dorian]]  (unquoted list items)
		expect(parseLinkList([[["Mira"]], [["Dorian"]]]).map((p) => p.isLink)).toEqual([true, true]);
		expect(parseLinkList(null)).toEqual([]);
		expect(parseLinkList(["", null])).toEqual([]);
	});

	it("reads several POVs in a scene break, keeping link aliases whole", () => {
		const o = parseSceneBreakLine("%% scene | pov: [[Mira|the girl]], Dorian %%");
		expect(o?.pov?.map((p) => p.name)).toEqual(["Mira", "Dorian"]);
	});

	it("reads each scene's summary from the callout at its start, never inherited", () => {
		const text = [
			"---", "chapter: 1", "---",
			"> [!summary]", "> Mira arrives.", "",
			"Opening.", "",
			"%% scene | pov: [[Dorian]] %%", "",
			"> [!SUMMARY] Dorian finds the letter,", "> and burns it.", "",
			"Later.", "",
			"%% scene %%", "",
			"End.", "",
			"> [!summary]", "> Not at the start, so not a summary.",
		].join("\n");
		const scenes = buildScenes("a.md", parseChapterFields({ chapter: 1 }, "01 A"), text);
		expect(scenes.map((s) => s.summary)).toEqual(["Mira arrives.", "Dorian finds the letter,\nand burns it.", null]);
	});

	it("ignores empty summary blocks and other callouts", () => {
		expect(findSummaryBlock(["> [!summary]", ">"], 0)).toBeNull();
		expect(findSummaryBlock(["> [!note]", "> hi"], 0)).toBeNull();
		expect(findSummaryBlock(["", "", "> [!summary]-", "> Folded."], 0)).toBe("Folded.");
	});
});

describe("cast", () => {
	it("reads cast from frontmatter and scene breaks; scenes inherit the chapter's cast", () => {
		const text = ["---", "chapter: 1", "---", "Opening.", "", "%% scene | cast: [[Kira]], [[Dorian]] %%", "", "Later.", "", "%% scene | pov: [[Kira]] %%", "", "End."].join("\n");
		const fields = parseChapterFields({ chapter: 1, cast: ["[[Mira]]", "Tobin"] }, "01 A");
		expect(fields.cast.map((c) => c.name)).toEqual(["Mira", "Tobin"]);
		const scenes = buildScenes("a.md", fields, text);
		expect(scenes.map((s) => s.cast.map((c) => c.name))).toEqual([["Mira", "Tobin"], ["Kira", "Dorian"], ["Mira", "Tobin"]]);
	});
});
