import { describe, expect, it } from "vitest";
import { chapterHeading, chapterLabel, compileManuscript, readerNumbers } from "../src/model/compile";
import { parseChapterFields, parseFlag } from "../src/model/parser";

const ch = (number: number | null, interlude = false) => ({ number, interlude });

describe("interlude: true", () => {
	it("is read from chapter properties", () => {
		expect(parseChapterFields({ interlude: true }, "08 The Fire").interlude).toBe(true);
		expect(parseChapterFields({ interlude: "Yes" }, "08 The Fire").interlude).toBe(true);
		expect(parseChapterFields({}, "08 The Fire").interlude).toBe(false);
		expect(parseChapterFields(null, "08 The Fire").interlude).toBe(false);
	});
	it("parseFlag only accepts clear yeses", () => {
		for (const v of [true, "true", " TRUE ", "yes"]) expect(parseFlag(v)).toBe(true);
		for (const v of [false, "false", "no", 1, null, undefined, ""]) expect(parseFlag(v)).toBe(false);
	});
});

describe("readerNumbers", () => {
	it("skips interludes: Chapter 7, Interlude, Chapter 8", () => {
		expect(readerNumbers([ch(7), ch(8, true), ch(9), ch(10)])).toEqual([7, null, 8, 9]);
	});
	it("keeps gaps in the story's own numbering", () => {
		expect(readerNumbers([ch(2), ch(3, true), ch(5)])).toEqual([2, null, 4]);
	});
	it("doesn't count unnumbered interludes, and leaves unnumbered chapters alone", () => {
		expect(readerNumbers([ch(1), ch(null, true), ch(2), ch(null)])).toEqual([1, null, 2, null]);
	});
	it("is unchanged with no interludes", () => {
		expect(readerNumbers([ch(1), ch(2), ch(3)])).toEqual([1, 2, 3]);
	});
});

describe("interlude headings", () => {
	it("labels interludes", () => {
		expect(chapterLabel(8, "The Fire", true)).toBe("Interlude: The Fire");
		expect(chapterHeading(null, "The Fire", true)).toBe("# Interlude: The Fire");
		expect(chapterLabel(8, "Ashes")).toBe("Chapter 8: Ashes");
	});
	it("compiles with reader numbers", () => {
		const out = compileManuscript([
			{ number: 7, title: "Night Watch", text: "A." },
			{ number: null, title: "The Fire", interlude: true, text: "B." },
			{ number: 8, title: "The Ferry", text: "C." },
		]);
		expect(out).toBe("# Chapter 7: Night Watch\n\nA.\n\n# Interlude: The Fire\n\nB.\n\n# Chapter 8: The Ferry\n\nC.\n");
	});
});
