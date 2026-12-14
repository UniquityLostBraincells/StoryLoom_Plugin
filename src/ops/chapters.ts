/**
 * Creating new notes. These only ever create files; they never overwrite.
 */

import { App, TFile, TFolder, normalizePath } from "obsidian";
import type { StoryIndex } from "../model/index";
import type { EntityType } from "../model/types";
import { chapterFileName, nextChapterNumber, padWidth, safeTitle, summaryCallout } from "../model/format";
import type { StoryLoomSettings } from "../settings";
import { unusedPlotlineColor } from "../model/colors";

/** Make sure a folder (and its parents) exists. */
export async function ensureFolder(app: App, path: string): Promise<void> {
	const clean = normalizePath(path);
	if (clean === "" || clean === "/") return;
	const existing = app.vault.getAbstractFileByPath(clean);
	if (existing instanceof TFolder) return;
	if (existing) throw new Error(`"${clean}" exists but is a file, not a folder.`);
	await app.vault.createFolder(clean);
}

/**
 * Turn what the user typed for POV or place into a frontmatter value:
 * - already a [[link]]          → kept as is
 * - matches an existing note    → [[That Note]]
 * - anything else               → plain text
 */
export function toFieldValue(index: StoryIndex, typed: string, type: EntityType): string {
	const t = typed.trim();
	if (t === "" || /^\[\[.*\]\]$/.test(t)) return t;
	const entity = index.findEntity(t, type);
	return entity ? `[[${entity.name}]]` : t;
}

export interface NewChapterInput {
	/** Chapter number chosen in the modal (usually the next one). */
	number: number;
	title: string;
	plotline: string;
	/** Zero, one or more POV names. */
	pov: string[];
	/** Characters who appear. */
	cast: string[];
	summary: string;
	/** An interlude: written as `interlude: true`. */
	interlude?: boolean;
}

export async function createChapter(
	app: App,
	settings: StoryLoomSettings,
	index: StoryIndex,
	input: NewChapterInput
): Promise<TFile> {
	const title = input.title.trim();
	if (safeTitle(title) === "") throw new Error("The title needs at least one letter or number.");

	const num = input.number;
	if (!Number.isInteger(num) || num < 1) throw new Error("The chapter number must be a whole number, 1 or more.");
	// Pad to fit the biggest number in the story, so "100" doesn't sit next to "07".
	const biggest = nextChapterNumber([...index.snapshot.chapters.map((c) => c.number), num]) - 1;
	const width = padWidth(settings.padding, biggest);
	const folder = normalizePath(settings.folders.chapters);
	const path = normalizePath(`${folder}/${chapterFileName(num, title, width)}.md`);

	if (app.vault.getAbstractFileByPath(path)) {
		throw new Error(`A note called "${path}" already exists.`);
	}

	await ensureFolder(app, folder);
	// The opening scene's summary is the first block of the body.
	const callout = summaryCallout(input.summary);
	const file = await app.vault.create(path, callout ? `${callout}\n\n` : "\n");

	// Let Obsidian write the YAML so titles with ":" or quotes are escaped properly.
	const plotline = input.plotline.trim();
	const existingPlotline = plotline ? index.findPlotline(plotline) : null;
	const pov = input.pov.map((p) => toFieldValue(index, p, "character")).filter((p) => p !== "");
	await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
		fm.chapter = num;
		fm.title = title;
		if (input.interlude) fm.interlude = true;
		if (plotline) fm.plotline = existingPlotline ? existingPlotline.name : plotline;
		// One POV is written as text, several as a list.
		if (pov.length === 1) fm.pov = pov[0];
		else if (pov.length > 1) fm.pov = pov;
		// Cast is always a list, so Obsidian shows it as one in Properties.
		const cast = input.cast.map((c) => toFieldValue(index, c, "character")).filter((c) => c !== "");
		if (cast.length) fm.cast = cast;
		fm.status = "idea";
	});
	return file;
}

let recentColors: { color: string; at: number }[] = [];

/**
 * Create Plotlines/<name>.md with a color no other plotline uses.
 * Returns null if a note with that name already exists.
 */
export async function createPlotlineNote(
	app: App,
	settings: StoryLoomSettings,
	index: StoryIndex,
	name: string
): Promise<TFile | null> {
	const clean = safeTitle(name);
	if (clean === "") return null;
	const folder = normalizePath(settings.folders.plotlines);
	const path = normalizePath(`${folder}/${clean}.md`);
	if (app.vault.getAbstractFileByPath(path)) return null;

	await ensureFolder(app, folder);
	// Also avoid colors handed out a moment ago (e.g. two branches of one split),
	// which the index hasn't picked up yet.
	const now = Date.now();
	recentColors = recentColors.filter((r) => now - r.at < 10_000);
	const color = unusedPlotlineColor([...index.snapshot.plotlines.map((p) => p.shownColor), ...recentColors.map((r) => r.color)]);
	recentColors.push({ color, at: now });
	return app.vault.create(
		path,
		`---\ntype: plotline\ncolor: "${color}"\n---\n\nWhat is this plotline about? Who is in it, and where is it heading?\n`
	);
}

/**
 * Find or create Characters/<name>.md. `created` is false if it was already there
 * (for example, made a moment ago for the POV list).
 */
export async function getOrCreateCharacterNote(
	app: App,
	settings: StoryLoomSettings,
	name: string
): Promise<{ file: TFile; created: boolean } | null> {
	const clean = safeTitle(name);
	if (clean === "") return null;
	const folder = normalizePath(settings.folders.characters);
	const path = normalizePath(`${folder}/${clean}.md`);
	const existing = app.vault.getAbstractFileByPath(path);
	if (existing instanceof TFile) return { file: existing, created: false };
	if (existing) return null;

	await ensureFolder(app, folder);
	const file = await app.vault.create(path, "---\ntype: character\naliases: []\n---\n\n");
	return { file, created: true };
}

/**
 * Turn character names typed in a modal (POV or cast) into frontmatter values, creating
 * character notes for new names first if asked to. Created names become [[links]].
 */
export async function resolveCharacters(
	app: App,
	settings: StoryLoomSettings,
	index: StoryIndex,
	names: string[],
	createMissing: boolean
): Promise<{ values: string[]; created: TFile[] }> {
	const values: string[] = [];
	const created: TFile[] = [];
	for (const name of names) {
		const isLink = /^\[\[.*\]\]$/.test(name.trim());
		if (createMissing && !isLink && !index.findEntity(name, "character")) {
			const note = await getOrCreateCharacterNote(app, settings, name);
			if (note) {
				if (note.created) created.push(note.file);
				values.push(`[[${note.file.basename}]]`);
				continue;
			}
		}
		values.push(toFieldValue(index, name, "character"));
	}
	return { values: values.filter((v) => v !== ""), created };
}
