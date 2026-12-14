import { describe, expect, it } from "vitest";
import {
	chapterHeading,
	cleanChapterScenes,
	compileManuscript,
	inScope,
	linkText,
	manuscriptFileName,
} from "../src/model/compile";

const CHAPTER = [
	"---",
	"chapter: 1",
	"title: The Gate",
	"pov: \"[[Mira]]\"",
	"---",
	"",
	"> [!summary]",
	"> Mira watches the gate close.",
	"",
	"[[Mira]] waited at the gate. %% fix this later %%",
	"",
	"%% a note to myself",
	"that spans lines %%",
	"",
	"[[Characters/Old Brann|The old man]] said nothing. #setup/the-locket",
	"",
	"%% scene | pov: [[Dorian]] | title: Far North %%",
	"",
	"> [!summary] Dorian gets the order.",
	"",
	"#payoff/the-locket Dorian read the order. ![[map.png]]",
	"",
	"```",
	"%% kept in code %% [[kept]]",
	"```",
].join("\n");

describe("cleanChapterScenes", () => {
	it("removes properties, summaries, comments, scene breaks and story tags; unlinks links", () => {
		expect(cleanChapterScenes(CHAPTER)).toEqual([
			"Mira waited at the gate.\n\nThe old man said nothing.",
			"Dorian read the order. ![[map.png]]\n\n```\n%% kept in code %% [[kept]]\n```",
		]);
	});
	it("never changes the text it was given", () => {
		const copy = CHAPTER.slice();
		cleanChapterScenes(CHAPTER);
		expect(CHAPTER).toBe(copy);
	});
	it("drops scenes left empty, so no separator stands alone", () => {
		const text = "%% scene | title: A %%\n\n> [!summary] Only a summary.\n\n%% scene | title: B %%\n\nReal text.";
		expect(cleanChapterScenes(text)).toEqual(["Real text."]);
	});
	it("handles a chapter with no properties and Windows line endings", () => {
		expect(cleanChapterScenes("Line one.\r\n\r\n\r\n\r\nLine two.\r\n")).toEqual(["Line one.\n\nLine two."]);
	});
	it("returns nothing for an empty chapter", () => {
		expect(cleanChapterScenes("---\nchapter: 2\n---\n")).toEqual([]);
	});
});

describe("linkText", () => {
	it("uses the alias, else the note name without folder or heading", () => {
		expect(linkText("Mira", "her")).toBe("her");
		expect(linkText("Characters/Mira#Early life", undefined)).toBe("Mira");
		expect(linkText("The Old Mill", "")).toBe("The Old Mill");
	});
});

describe("compileManuscript", () => {
	it("adds headings and scene separators, in the order given", () => {
		const out = compileManuscript([
			{ number: 1, title: "The Gate", text: CHAPTER },
			{ number: null, title: "Epilogue", text: "The end." },
			{ number: 3, title: "Empty", text: "" },
		]);
		expect(out).toBe(
			"# Chapter 1: The Gate\n\n" +
				"Mira waited at the gate.\n\nThe old man said nothing.\n\n* * *\n\n" +
				"Dorian read the order. ![[map.png]]\n\n```\n%% kept in code %% [[kept]]\n```\n\n" +
				"# Epilogue\n\nThe end.\n\n" +
				"# Chapter 3: Empty\n"
		);
	});
});

describe("helpers", () => {
	it("chapterHeading", () => {
		expect(chapterHeading(7, "The Market")).toBe("# Chapter 7: The Market");
		expect(chapterHeading(null, "Prologue")).toBe("# Prologue");
	});
	it("inScope", () => {
		expect(["idea", "draft", "done"].filter((s) => inScope(s as never, "all"))).toHaveLength(3);
		expect(["idea", "draft", "done"].filter((s) => inScope(s as never, "drafted"))).toEqual(["draft", "done"]);
		expect(["idea", "draft", "done"].filter((s) => inScope(s as never, "done"))).toEqual(["done"]);
	});
	it("manuscriptFileName", () => {
		expect(manuscriptFileName("The Ash: Book 1?", "x")).toBe("The Ash Book 1");
		expect(manuscriptFileName("  ", "My Vault")).toBe("My Vault");
	});
});
