import { describe, expect, it } from "vitest";
import { proseLines } from "../src/model/appearances";
import { findBodyStartLine, findSummaryRange, splitLines } from "../src/model/parser";
import { blankRanges, countWords, formatWordCount } from "../src/model/wordCount";

describe("countWords", () => {
	it("counts plain words", () => {
		expect(countWords("Mira pushed through the market crowd.")).toBe(6);
		expect(countWords("")).toBe(0);
		expect(countWords("   \n\n  ")).toBe(0);
	});
	it("keeps contractions and hyphenated words whole", () => {
		expect(countWords("Don't go — it's a well-known trap.")).toBe(6);
		expect(countWords("Mira’s knife")).toBe(2);
	});
	it("ignores punctuation, dashes and scene markers on their own", () => {
		expect(countWords("* * *")).toBe(0);
		expect(countWords("— ... !? --")).toBe(0);
	});
	it("ignores Markdown marks", () => {
		expect(countWords("## The *bold* and **strong** _one_\n- a list item\n> quoted text")).toBe(10);
	});
	it("counts links as the words they show", () => {
		expect(countWords("[[Mira|her]] smiled")).toBe(2);
		expect(countWords("at [[The Old Mill]]")).toBe(4);
		expect(countWords("see [[Characters/Mira#Early life]]")).toBe(2);
		expect(countWords("a [web page](https://example.com/a-b-c) here")).toBe(4);
	});
	it("ignores embeds, images, HTML tags, URLs and setup/payoff tags", () => {
		expect(countWords("![[map.png]] ![alt text](x.png) <span>word</span> https://example.com/long/path")).toBe(1);
		expect(countWords("She hid the locket. #setup/the-locket")).toBe(4);
		expect(countWords("#payoff/the-locket It was there.")).toBe(3);
	});
	it("counts numbers and letters from other languages", () => {
		expect(countWords("In 1999 Zoë met Ágnes")).toBe(5);
	});
});

describe("findSummaryRange", () => {
	const lines = ["---", "chapter: 1", "---", "", "> [!summary]", "> One line.", "> Two.", "", "Prose."];
	it("finds the callout lines (end exclusive)", () => {
		expect(findSummaryRange(lines, 3)).toEqual({ start: 4, end: 7 });
	});
	it("returns null when the scene doesn't start with one", () => {
		expect(findSummaryRange(lines, 7)).toBeNull();
	});
});

describe("chapter word count (prose only)", () => {
	it("leaves out properties, scene break lines, comments, code and summaries", () => {
		const text = [
			"---",
			"chapter: 1",
			"title: Many words here",
			"---",
			"> [!summary]",
			"> A summary that must not count.",
			"",
			"One two three. %% hidden note %%",
			"",
			"```",
			"code that must not count",
			"```",
			"",
			"%% scene | pov: [[Dorian]] %%",
			"",
			"> [!summary] Also not counted.",
			"",
			"Four `inline code` five.",
		].join("\n");
		const lines = splitLines(text);
		const prose = proseLines(lines, findBodyStartLine(lines));
		const counted = blankRanges(prose, [findSummaryRange(lines, 4)!, findSummaryRange(lines, 14)!]);
		expect(countWords(counted.join("\n"))).toBe(5);
	});
});

describe("formatWordCount", () => {
	it("formats with separators and plural", () => {
		expect(formatWordCount(0)).toBe("0 words");
		expect(formatWordCount(1)).toBe("1 word");
		expect(formatWordCount(2340)).toBe("2,340 words");
	});
});
