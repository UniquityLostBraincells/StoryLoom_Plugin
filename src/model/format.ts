/**
 * Builds the text Story Loom writes: chapter file names and scene break lines.
 * Pure functions, no Obsidian imports, so they can be unit tested.
 * The renumbering step reuses `padWidth` and `chapterFileName`.
 */

import type { PaddingMode } from "../settings";

/** How many digits chapter numbers get, given the biggest chapter number in the story. */
export function padWidth(mode: PaddingMode, maxNumber: number): number {
	const needed = String(Math.max(0, Math.floor(maxNumber))).length;
	const minimum = mode === "auto" ? 2 : mode;
	return Math.max(minimum, needed);
}

/**
 * Remove characters that aren't allowed in file names or that break links:
 * \ / : * ? " < > | # ^ [ ]  Also squash spaces and trim dots at the ends.
 */
export function safeTitle(title: string): string {
	return title
		.replace(/[\\/:*?"<>|#^[\]]/g, " ")
		.replace(/\s+/g, " ")
		.trim()
		.replace(/^\.+|\.+$/g, "")
		.trim();
}

/** (7, "The Market", 2) → "07 The Market" (no ".md"). */
export function chapterFileName(num: number, title: string, width: number): string {
	const t = safeTitle(title);
	const n = String(num).padStart(width, "0");
	return t === "" ? n : `${n} ${t}`;
}

/** One more than the highest chapter number, or 1 for the first chapter. */
export function nextChapterNumber(numbers: (number | null)[]): number {
	let max = 0;
	for (const n of numbers) if (n !== null && n > max) max = n;
	return max + 1;
}

export interface SceneBreakInput {
	plotline?: string;
	/** One or more POV names or [[links]]. */
	pov?: string | string[];
	/** Characters who appear. */
	cast?: string | string[];
	where?: string;
	title?: string;
}

/**
 * Make a value safe inside a scene break line: no line breaks, no "%%"
 * (which would end the comment) and no "|" outside a [[link]] (which would
 * start a new field).
 */
function cleanSceneValue(value: string): string {
	const oneLine = value.replace(/[\r\n]+/g, " ").replace(/%%/g, "%").trim();
	const link = /^\[\[[^\]]*\]\]$/.test(oneLine);
	return (link ? oneLine : oneLine.replace(/\|/g, "/")).replace(/\s+/g, " ");
}

/** {pov: "[[Dorian]]", title: "Cold Watch"} → "%% scene | pov: [[Dorian]] | title: Cold Watch %%" */
export function sceneBreakLine(input: SceneBreakInput): string {
	const parts = ["%% scene"];
	for (const key of ["plotline", "pov", "cast", "where", "title"] as const) {
		const raw = input[key];
		if (!raw) continue;
		// Several POVs are cleaned one by one, then joined with commas.
		const list = (Array.isArray(raw) ? raw : [raw]).map(cleanSceneValue).filter((v) => v !== "");
		const v = key === "pov" || key === "cast" ? list.map((x) => (x.startsWith("[[") ? x : x.replace(/,/g, " "))).join(", ") : list.join(", ");
		if (v !== "") parts.push(`${key}: ${v}`);
	}
	return parts.join(" | ") + " %%";
}

/**
 * "Mira arrives." → "> [!summary]\n> Mira arrives."
 * Line breaks are kept; empty text gives "".
 */
export function summaryCallout(text: string): string {
	const lines = text.replace(/\r\n?/g, "\n").trim().split("\n").map((l) => l.trim());
	if (lines.join("") === "") return "";
	return ["> [!summary]", ...lines.map((l) => (l === "" ? ">" : `> ${l}`))].join("\n");
}

export interface CursorContext {
	/** Text on the cursor's line before the cursor. */
	before: string;
	/** Text on the cursor's line after the cursor. */
	after: string;
	/** The line above the cursor's line, or null at the top of the file. */
	prevLine: string | null;
	/** The line below the cursor's line, or null at the end of the file. */
	nextLine: string | null;
}

/**
 * The exact text to insert at the cursor so the scene break ends up on its
 * own line with a blank line above and below. Only ever adds text.
 */
export function sceneBreakInsertion(line: string, ctx: CursorContext): string {
	let prefix = "";
	if (ctx.before.trim() !== "") prefix = "\n\n";
	else if (ctx.before !== "") prefix = "\n"; // only spaces before the cursor
	else if (ctx.prevLine !== null && ctx.prevLine.trim() !== "") prefix = "\n";

	let suffix = "";
	if (ctx.after.trim() !== "") suffix = "\n\n";
	else if (ctx.nextLine !== null && ctx.nextLine.trim() !== "") suffix = "\n";
	else if (ctx.nextLine === null) suffix = "\n\n"; // end of file: leave room to keep writing

	return prefix + line + suffix;
}
