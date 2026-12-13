import { describe, expect, it } from "vitest";
import {
	chapterFileName,
	nextChapterNumber,
	padWidth,
	safeTitle,
	sceneBreakInsertion,
	sceneBreakLine,
	summaryCallout,
} from "../src/model/format";
import { findSummaryBlock, parseSceneBreakLine } from "../src/model/parser";

describe("padWidth", () => {
	it("auto uses 2 digits, growing past 99", () => {
		expect(padWidth("auto", 7)).toBe(2);
		expect(padWidth("auto", 99)).toBe(2);
		expect(padWidth("auto", 100)).toBe(3);
	});
	it("fixed modes are a minimum", () => {
		expect(padWidth(3, 7)).toBe(3);
		expect(padWidth(2, 1234)).toBe(4);
	});
});

describe("chapterFileName", () => {
	it("pads the number", () => {
		expect(chapterFileName(7, "The Market", 2)).toBe("07 The Market");
		expect(chapterFileName(7, "The Market", 3)).toBe("007 The Market");
		expect(chapterFileName(120, "End", 2)).toBe("120 End");
	});
	it("removes characters that break files or links", () => {
		expect(safeTitle('What? A "Trap": [Part 1/2] #3 | ^x')).toBe("What A Trap Part 1 2 3 x");
		expect(chapterFileName(1, "...", 2)).toBe("01");
	});
});

describe("nextChapterNumber", () => {
	it("is max + 1, ignoring unnumbered", () => {
		expect(nextChapterNumber([])).toBe(1);
		expect(nextChapterNumber([1, 5, null, 3])).toBe(6);
	});
});

describe("sceneBreakLine", () => {
	it("leaves out empty fields", () => {
		expect(sceneBreakLine({})).toBe("%% scene %%");
		expect(sceneBreakLine({ pov: "[[Dorian]]", title: "", where: "  " })).toBe("%% scene | pov: [[Dorian]] %%");
	});
	it("writes fields in a fixed order", () => {
		expect(sceneBreakLine({ title: "Dawn", plotline: "North", where: "Keep", pov: "Mira" })).toBe(
			"%% scene | plotline: North | pov: Mira | where: Keep | title: Dawn %%"
		);
	});
	it("cleans values that would break the line", () => {
		const line = sceneBreakLine({ title: "a | b %% c\nd", pov: "[[Mira|the girl]]" });
		expect(line).toBe("%% scene | pov: [[Mira|the girl]] | title: a / b % c d %%");
	});
	it("round-trips through the parser", () => {
		const line = sceneBreakLine({ plotline: "The Northern Front", pov: "[[Dorian]]", where: "Ashford", title: "Rain, then fire" });
		const o = parseSceneBreakLine(line);
		expect(o?.plotline?.name).toBe("The Northern Front");
		expect(o?.pov?.[0]?.name).toBe("Dorian");
		expect(o?.where?.name).toBe("Ashford");
		expect(o?.title).toBe("Rain, then fire");
	});
});

describe("sceneBreakInsertion", () => {
	const L = "%% scene %%";
	it("on a blank line between paragraphs", () => {
		expect(sceneBreakInsertion(L, { before: "", after: "", prevLine: "Para one.", nextLine: "Para two." })).toBe(`\n${L}\n`);
	});
	it("on a blank line already surrounded by blank lines", () => {
		expect(sceneBreakInsertion(L, { before: "", after: "", prevLine: "", nextLine: "" })).toBe(L);
	});
	it("in the middle of a paragraph splits it", () => {
		expect(sceneBreakInsertion(L, { before: "First half.", after: " Second half.", prevLine: null, nextLine: null })).toBe(
			`\n\n${L}\n\n`
		);
	});
	it("at the end of a paragraph with a blank line after", () => {
		expect(sceneBreakInsertion(L, { before: "The end.", after: "", prevLine: "", nextLine: "" })).toBe(`\n\n${L}`);
	});
	it("at the very end of the file leaves room to keep writing", () => {
		expect(sceneBreakInsertion(L, { before: "Last line.", after: "", prevLine: "", nextLine: null })).toBe(`\n\n${L}\n\n`);
	});
	it("only adds text: the original line survives", () => {
		const before = "Mira ran.";
		const after = " Dorian waited.";
		const out = before + sceneBreakInsertion(L, { before, after, prevLine: null, nextLine: null }) + after;
		expect(out.replace(L, "").replace(/\n/g, "")).toBe(before + after);
	});
});

describe("sceneBreakLine with several POVs and a summary", () => {
	it("joins POVs with commas and round-trips", () => {
		const line = sceneBreakLine({ pov: ["[[Mira|the girl]]", "Dorian"] });
		expect(line).toBe("%% scene | pov: [[Mira|the girl]], Dorian %%");
		expect(parseSceneBreakLine(line)?.pov?.map((p) => p.name)).toEqual(["Mira", "Dorian"]);
	});

	it("writes a summary callout that the parser reads back", () => {
		expect(summaryCallout("  ")).toBe("");
		const block = summaryCallout("They meet.\r\n\nAt last.");
		expect(block).toBe("> [!summary]\n> They meet.\n>\n> At last.");
		expect(findSummaryBlock(block.split("\n"), 0)).toBe("They meet.\n\nAt last.");
	});
});

describe("sceneBreakLine with cast", () => {
	it("writes cast after pov and reads it back", () => {
		const line = sceneBreakLine({ pov: ["[[Mira]]"], cast: ["[[Kira]]", "[[Dorian]]"], title: "Dawn" });
		expect(line).toBe("%% scene | pov: [[Mira]] | cast: [[Kira]], [[Dorian]] | title: Dawn %%");
		expect(parseSceneBreakLine(line)?.cast?.map((c) => c.name)).toEqual(["Kira", "Dorian"]);
	});
});
