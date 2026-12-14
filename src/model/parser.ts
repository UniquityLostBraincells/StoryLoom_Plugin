/**
 * Turns chapter frontmatter and chapter text into Story Loom data.
 *
 * Rules for this file:
 * - Pure functions only, no Obsidian imports, so the unit tests can run it.
 * - Never throw on bad input. Anything odd becomes "not set".
 */

import {
	CHAPTER_STATUSES,
	type ChapterStatus,
	type LinkOrText,
	type Scene,
	type SceneBreak,
	type SceneOverrides,
} from "./types";

// ---------------------------------------------------------------------------
// Small value helpers
// ---------------------------------------------------------------------------

/** Lower-case, trim and squash spaces, so "The  Rebellion " matches "the rebellion". */
export function normalizeKey(name: string): string {
	return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Read a field that may be plain text or a wikilink.
 *
 * Handles the ways a link can arrive from YAML:
 * - `"[[Mira]]"`           → the string "[[Mira]]"
 * - `[[Mira]]` (unquoted)  → YAML reads this as a nested list [["Mira"]]
 * - `[Mira]` or a list     → the first item is used
 */
export function parseLinkOrText(value: unknown): LinkOrText | null {
	// Unwrap lists. An unquoted [[Mira]] is a list inside a list in YAML,
	// and counts as a link.
	let depth = 0;
	while (Array.isArray(value)) {
		if (value.length === 0) return null;
		value = value[0];
		depth++;
	}
	if (typeof value === "number") value = String(value);
	if (typeof value !== "string") return null;

	const text = value.trim();
	if (text === "") return null;

	const link = /^\[\[([^\]]*)\]\]$/.exec(text);
	if (link || depth >= 2) {
		const inner = link ? link[1] : text;
		// Drop a display alias ("Mira|the girl") and a heading ("Mira#Early life").
		const target = inner.split("|")[0].split("#")[0].trim();
		if (target === "") return null;
		const name = basenameOf(target);
		return { name, isLink: true, target };
	}
	return { name: text, isLink: false, target: text };
}

/**
 * Read a field that may hold several names, like `pov`.
 * Accepts a single value, a YAML list, or (in scene breaks) comma-separated
 * text such as `[[Mira]], [[Dorian]]`. Empty or broken items are skipped.
 */
export function parseLinkList(value: unknown): LinkOrText[] {
	let items: unknown[];
	if (Array.isArray(value)) {
		// An unquoted [[Mira]] arrives as [["Mira"]]: one link, not a list.
		if (value.length === 1 && Array.isArray(value[0]) && !Array.isArray(value[0][0])) {
			items = [value];
		} else {
			// Inner lists are unquoted links: wrap them again so they still count as links.
			items = value.map((v) => (Array.isArray(v) ? [v] : v));
		}
	} else if (typeof value === "string") {
		items = splitOutsideLinks(value, ",");
	} else {
		items = [value];
	}
	const out: LinkOrText[] = [];
	for (const item of items) {
		const v = parseLinkOrText(item);
		if (v) out.push(v);
	}
	return out;
}

/** Split on a character, but not inside [[...]], so `[[Mira|the girl]]` stays whole. */
export function splitOutsideLinks(text: string, sep: string): string[] {
	const parts: string[] = [];
	let current = "";
	let depth = 0;
	for (let i = 0; i < text.length; i++) {
		const two = text.slice(i, i + 2);
		if (two === "[[") {
			depth++;
			current += two;
			i++;
		} else if (two === "]]" && depth > 0) {
			depth--;
			current += two;
			i++;
		} else if (text[i] === sep && depth === 0) {
			parts.push(current);
			current = "";
		} else {
			current += text[i];
		}
	}
	parts.push(current);
	return parts;
}

/** "Characters/Mira.md" → "Mira" */
export function basenameOf(path: string): string {
	const last = path.split("/").pop() ?? path;
	return last.replace(/\.md$/i, "").trim();
}

/** Accepts 7, "7", " 07 ". Returns null for anything else. */
export function parseChapterNumber(value: unknown): number | null {
	if (typeof value === "number") {
		return Number.isFinite(value) && Number.isInteger(value) ? value : null;
	}
	if (typeof value === "string" && /^\s*\d+\s*$/.test(value)) {
		return parseInt(value, 10);
	}
	return null;
}

export function parseStatus(value: unknown): ChapterStatus {
	if (typeof value === "string") {
		const s = value.trim().toLowerCase();
		if ((CHAPTER_STATUSES as readonly string[]).includes(s)) return s as ChapterStatus;
	}
	return "idea";
}

/** Plain text field (like `title`). Numbers are accepted and turned into text. */
export function parseText(value: unknown): string | null {
	if (typeof value === "number") return String(value);
	if (typeof value !== "string") return null;
	const t = value.trim();
	return t === "" ? null : t;
}

/** `aliases` can be a list or a single string. */
export function parseAliases(value: unknown): string[] {
	const list = Array.isArray(value) ? value : [value];
	const out: string[] = [];
	for (const item of list) {
		const t = parseText(item);
		if (t) out.push(t);
	}
	return out;
}

/** "07 The Market" → { number: 7, title: "The Market" } */
export function parseChapterFileName(basename: string): { number: number | null; title: string } {
	const m = /^(\d+)\s*[-.–—:]?\s*(.*)$/.exec(basename.trim());
	if (!m) return { number: null, title: basename.trim() };
	const title = m[2].trim();
	return { number: parseInt(m[1], 10), title: title === "" ? basename.trim() : title };
}

// ---------------------------------------------------------------------------
// Chapter frontmatter
// ---------------------------------------------------------------------------

export interface ChapterFields {
	number: number | null;
	title: string;
	status: ChapterStatus;
	plotline: LinkOrText | null;
	pov: LinkOrText[];
	cast: LinkOrText[];
	where: LinkOrText | null;
	/** `interlude: true`: an interlude, not a numbered chapter, for readers. */
	interlude: boolean;
}

/** true, "true" or "yes" (any case) count as yes. */
export function parseFlag(value: unknown): boolean {
	if (value === true) return true;
	return typeof value === "string" && ["true", "yes"].includes(value.trim().toLowerCase());
}

/**
 * Read a chapter's frontmatter. Missing `chapter` or `title` fall back to the
 * file name ("07 The Market"), so a chapter with no frontmatter still works.
 */
export function parseChapterFields(
	frontmatter: Record<string, unknown> | null | undefined,
	basename: string
): ChapterFields {
	const fm = frontmatter ?? {};
	const fromName = parseChapterFileName(basename);
	return {
		number: parseChapterNumber(fm.chapter) ?? fromName.number,
		title: parseText(fm.title) ?? fromName.title,
		status: parseStatus(fm.status),
		plotline: parseLinkOrText(fm.plotline),
		pov: parseLinkList(fm.pov),
		cast: parseLinkList(fm.cast),
		where: parseLinkOrText(fm.where),
		interlude: parseFlag(fm.interlude),
	};
}

// ---------------------------------------------------------------------------
// Scene breaks:  %% scene | key: value | key: value %%
// ---------------------------------------------------------------------------

/** Matches the start of a scene break line: optional spaces, %%, optional spaces, "scene". */
const SCENE_START = /^\s*%%\s*scene(?![\w-])/i;

/** True if this line is a scene break (well-formed or not). */
export function isSceneBreakLine(line: string): boolean {
	return SCENE_START.test(line);
}

/**
 * Read one scene break line.
 * Returns null if the line isn't a scene break at all.
 * A malformed scene break returns empty overrides, never an error.
 */
export function parseSceneBreakLine(line: string): SceneOverrides | null {
	const start = SCENE_START.exec(line);
	if (!start) return null;

	const rest = line.slice(start[0].length);
	const close = rest.lastIndexOf("%%");
	// No closing %% → malformed → a break with no overrides.
	if (close === -1 || rest.slice(close + 2).trim() !== "") return {};

	const inside = rest.slice(0, close);
	const overrides: SceneOverrides = {};

	// The first part is whatever sits between "scene" and the first "|"; it's ignored.
	for (const part of splitOutsideLinks(inside, "|").slice(1)) {
		const colon = part.indexOf(":");
		if (colon === -1) continue;
		const key = part.slice(0, colon).trim().toLowerCase();
		const raw = part.slice(colon + 1).trim();
		if (raw === "") continue;

		if (key === "title") {
			overrides.title = raw;

		} else if (key === "pov" || key === "cast") {
			const list = parseLinkList(raw);
			if (list.length) overrides[key] = list;
		} else if (key === "plotline" || key === "where") {
			const v = parseLinkOrText(raw);
			if (v) overrides[key] = v;
		}
		// Unknown keys are ignored on purpose.
	}
	return overrides;
}

/**
 * The line where the chapter body starts (just after the frontmatter).
 * Returns 0 if there is no frontmatter.
 */
export function findBodyStartLine(lines: string[]): number {
	if (lines.length === 0 || lines[0].trimEnd() !== "---") return 0;
	for (let i = 1; i < lines.length; i++) {
		const l = lines[i].trimEnd();
		if (l === "---" || l === "...") return i + 1;
	}
	// Frontmatter never closed: Obsidian treats it as body text, so do we.
	return 0;
}

/** Split text into lines, accepting Windows (\r\n) and Unix (\n) line endings. */
export function splitLines(text: string): string[] {
	return text.split(/\r?\n/);
}

/**
 * Find every scene break in a chapter's full text.
 * Lines inside ``` or ~~~ code blocks are skipped.
 */
export function findSceneBreaks(text: string): SceneBreak[] {
	const lines = splitLines(text);
	const breaks: SceneBreak[] = [];
	let fence: string | null = null;

	for (let i = findBodyStartLine(lines); i < lines.length; i++) {
		const line = lines[i];
		const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
		if (fenceMatch) {
			const mark = fenceMatch[1];
			if (fence === null) fence = mark;
			else if (mark[0] === fence[0] && mark.length >= fence.length) fence = null;
			continue;
		}
		if (fence !== null) continue;

		const overrides = parseSceneBreakLine(line);
		if (overrides) breaks.push({ line: i, overrides });
	}
	return breaks;
}

// ---------------------------------------------------------------------------
// Scene summaries:  a "> [!summary]" callout at the start of a scene
// ---------------------------------------------------------------------------

const SUMMARY_START = /^\s*>\s*\[!summary\][+-]?\s?(.*)$/i;

/**
 * The lines of the summary callout that starts a scene (end exclusive), or
 * null if the scene doesn't start with one. Same rules as findSummaryBlock.
 */
export function findSummaryRange(lines: string[], start: number): { start: number; end: number } | null {
	let i = start;
	while (i < lines.length && lines[i].trim() === "") i++;
	if (i >= lines.length || !SUMMARY_START.test(lines[i])) return null;
	const first = i;
	for (i++; i < lines.length && /^\s*>/.test(lines[i]); i++);
	return { start: first, end: i };
}

/**
 * Read the summary callout that starts a scene, if there is one.
 * `start` is the first line of the scene's text (after the break line or the
 * frontmatter). Blank lines before the callout are skipped; anything else
 * means the scene has no summary.
 */
export function findSummaryBlock(lines: string[], start: number): string | null {
	const range = findSummaryRange(lines, start);
	if (!range) return null;
	const first = SUMMARY_START.exec(lines[range.start])!;

	const parts: string[] = [];
	if (first[1].trim() !== "") parts.push(first[1].trim());
	for (let i = range.start + 1; i < range.end; i++) {
		parts.push(lines[i].replace(/^\s*>\s?/, "").trim());
	}
	// Keep paragraph breaks, squash everything else.
	const text = parts.join("\n").replace(/\n{3,}/g, "\n\n").trim();
	return text === "" ? null : text;
}

/**
 * Build a chapter's scenes. The text before the first break is scene 0 and uses
 * the chapter's own fields. Each later scene starts from the chapter's fields
 * and replaces only what its break line sets.
 *
 * If the chapter starts with a scene break and has no text before it,
 * that empty first scene is dropped so the board doesn't show a blank card.
 */
export function buildScenes(
	chapterPath: string,
	fields: ChapterFields,
	text: string
): Omit<Scene, "plotlineKey" | "appearances" | "words">[] {
	const lines = splitLines(text);
	const bodyStart = findBodyStartLine(lines);
	const breaks = findSceneBreaks(text);

	const base = {
		chapterPath,
		plotline: fields.plotline,
		pov: fields.pov,
		cast: fields.cast,
		where: fields.where,
		status: fields.status,
	};

	const scenes: Omit<Scene, "plotlineKey" | "appearances" | "words">[] = [];

	const firstBreak = breaks.length > 0 ? breaks[0].line : lines.length;
	const openingHasText = lines.slice(bodyStart, firstBreak).some((l) => l.trim() !== "");
	if (openingHasText || breaks.length === 0) {
		scenes.push({ ...base, index: 0, line: bodyStart, title: null, summary: findSummaryBlock(lines, bodyStart) });
	}

	for (const b of breaks) {
		scenes.push({
			...base,
			index: scenes.length,
			line: b.line,
			title: b.overrides.title ?? null,
			summary: findSummaryBlock(lines, b.line + 1),
			plotline: b.overrides.plotline ?? base.plotline,
			pov: b.overrides.pov ?? base.pov,
			cast: b.overrides.cast ?? base.cast,
			where: b.overrides.where ?? base.where,
		});
	}
	return scenes;
}
