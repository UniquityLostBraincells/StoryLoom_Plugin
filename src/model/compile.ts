/**
 * Compile (stage 3, step 2): turn chapters into one clean manuscript.
 *
 * From each chapter this removes the properties, scene break lines,
 * %% comments %%, summary callouts and #setup/… / #payoff/… tags, and turns
 * [[links]] into their plain text ([[Mira|her]] → "her", [[Folder/Mira]] → "Mira").
 * Embeds (![[...]]), code blocks and everything else are left as they are.
 *
 * Each chapter gets a heading ("# Chapter 7: The Market", or "# The Market"
 * when it has no number), and scenes are separated by "* * *".
 *
 * Pure functions, no Obsidian imports, so they can be unit tested.
 * The step 2b reading view reuses cleanChapterScenes.
 */

import { findBodyStartLine, findSceneBreaks, findSummaryRange, splitLines } from "./parser";
import type { ChapterStatus } from "./types";

/** Which chapters to compile. */
export type CompileScope = "all" | "drafted" | "done";

export const COMPILE_SCOPES: { value: CompileScope; label: string }[] = [
	{ value: "all", label: "All chapters" },
	{ value: "drafted", label: "Draft and done chapters (leave out ideas)" },
	{ value: "done", label: "Done chapters only" },
];

export function inScope(status: ChapterStatus, scope: CompileScope): boolean {
	if (scope === "done") return status === "done";
	if (scope === "drafted") return status !== "idea";
	return true;
}

/** The text a link shows: its alias, else the note name without folder or heading. */
export function linkText(target: string, alias: string | undefined): string {
	if (alias !== undefined && alias.trim() !== "") return alias;
	const name = target.split(/[#^]/)[0].split("/").pop() ?? "";
	return name.trim() !== "" ? name : target.replace(/[#^]/g, " ").trim();
}

/** A wikilink that isn't an embed (no "!" in front). */
const WIKILINK = /(?<!!)\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g;
const TAG_CHARS = "[\\p{L}\\p{N}_\\-/]+";
const TAG_AT_START = new RegExp(`^([ \\t]*)#(?:setup|payoff)/${TAG_CHARS}[ \\t]*`, "giu");
const TAG_INSIDE = new RegExp(`[ \\t]+#(?:setup|payoff)/${TAG_CHARS}`, "giu");
const FENCE = /^\s*(`{3,}|~{3,})/;

/** Clean one line of prose (not inside a code block). */
function cleanLine(line: string): string {
	return line
		.replace(WIKILINK, (_m, target: string, alias?: string) => linkText(target, alias))
		.replace(TAG_AT_START, "$1")
		.replace(TAG_INSIDE, "");
}

/**
 * Remove %% comments %% (which can span lines) and clean each line.
 * Code blocks are kept exactly as written.
 */
function cleanLines(lines: string[]): string[] {
	const out: string[] = [];
	let fence: string | null = null;
	let inComment = false;
	for (const line of lines) {
		const fenceMatch = !inComment ? FENCE.exec(line) : null;
		if (fenceMatch) {
			const mark = fenceMatch[1];
			if (fence === null) fence = mark;
			else if (mark[0] === fence[0] && mark.length >= fence.length) fence = null;
			out.push(line);
			continue;
		}
		if (fence !== null) {
			out.push(line);
			continue;
		}

		let kept = "";
		let rest = line;
		const startedInComment = inComment;
		let hadComment = startedInComment;
		while (rest.length) {
			const at = rest.indexOf("%%");
			if (at === -1) {
				if (!inComment) kept += rest;
				break;
			}
			hadComment = true;
			if (!inComment) kept += rest.slice(0, at);
			inComment = !inComment;
			rest = rest.slice(at + 2);
		}
		// A line that was only a comment disappears instead of leaving a gap.
		if (hadComment && kept.trim() === "") continue;
		if (hadComment) kept = kept.replace(/[ \t]+$/, "");
		out.push(cleanLine(kept));
	}
	return out;
}

/** Drop blank lines at both ends and squash runs of blank lines into one. */
function tidy(lines: string[]): string {
	const out: string[] = [];
	for (const l of lines) {
		const blank = l.trim() === "";
		if (blank && (out.length === 0 || out[out.length - 1].trim() === "")) continue;
		out.push(blank ? "" : l.replace(/[ \t]+$/, ""));
	}
	while (out.length && out[out.length - 1] === "") out.pop();
	return out.join("\n");
}

/**
 * A chapter's scenes as clean text, in order. Scenes left empty by cleaning
 * (e.g. only a summary) are dropped, so no "* * *" stands on its own.
 */
export function cleanChapterScenes(text: string): string[] {
	const lines = splitLines(text);
	const bodyStart = findBodyStartLine(lines);
	const starts = [bodyStart, ...findSceneBreaks(text).map((b) => b.line)];
	const scenes: string[] = [];
	starts.forEach((start, i) => {
		const isBreak = i > 0;
		const end = starts[i + 1] ?? lines.length;
		let from = isBreak ? start + 1 : start;
		const summary = findSummaryRange(lines, from);
		if (summary && summary.end <= end) from = summary.end;
		const scene = tidy(cleanLines(lines.slice(from, end)));
		if (scene !== "") scenes.push(scene);
	});
	return scenes;
}

/**
 * "Chapter 7: The Market", "Interlude: The Fire", or just "The Market" for a
 * chapter with no number. `number` is the number readers see (readerNumbers).
 */
export function chapterLabel(number: number | null, title: string, interlude = false): string {
	if (interlude) return `Interlude: ${title}`;
	return number === null ? title : `Chapter ${number}: ${title}`;
}

/** "# Chapter 7: The Market", "# Interlude: The Fire", or "# The Market". */
export function chapterHeading(number: number | null, title: string, interlude = false): string {
	return `# ${chapterLabel(number, title, interlude)}`;
}

/**
 * The chapter numbers readers see, for chapters in reading order: each
 * chapter's own number minus the numbered interludes before it, so interludes
 * don't use up a number. Gaps in your numbering are kept. Interludes and
 * unnumbered chapters get null.
 */
export function readerNumbers(chapters: { number: number | null; interlude: boolean }[]): (number | null)[] {
	let interludesBefore = 0;
	return chapters.map((c) => {
		if (c.interlude) {
			if (c.number !== null) interludesBefore++;
			return null;
		}
		return c.number === null ? null : c.number - interludesBefore;
	});
}

export const SCENE_SEPARATOR = "* * *";

export interface CompileChapter {
	/** The number readers see (readerNumbers); ignored for interludes. */
	number: number | null;
	interlude?: boolean;
	title: string;
	/** The chapter file's whole text, properties included. */
	text: string;
}

/** The whole manuscript, chapters in the order given. */
export function compileManuscript(chapters: CompileChapter[]): string {
	return (
		chapters
			.map((c) => {
				const scenes = cleanChapterScenes(c.text);
				return [chapterHeading(c.number, c.title, c.interlude), ...(scenes.length ? [scenes.join(`\n\n${SCENE_SEPARATOR}\n\n`)] : [])].join("\n\n");
			})
			.join("\n\n") + "\n"
	);
}

/** A story title made safe to use as a file name. */
export function manuscriptFileName(title: string, fallback: string): string {
	const clean = title.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "");
	return clean === "" ? fallback : clean;
}
