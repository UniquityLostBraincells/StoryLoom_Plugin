/**
 * Creating new notes. These only ever create files; they never overwrite.
 */

import { App, TFile, TFolder, normalizePath } from "obsidian";
import type { StoryIndex } from "../model/index";
import type { EntityType } from "../model/types";
import { chapterFileName, nextChapterNumber, padWidth, safeTitle } from "../model/format";
import type { StoryLoomSettings } from "../settings";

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
	title: string;
	plotline: string;
	pov: string;
}

export async function createChapter(
	app: App,
	settings: StoryLoomSettings,
	index: StoryIndex,
	input: NewChapterInput
): Promise<TFile> {
	const title = input.title.trim();
	if (safeTitle(title) === "") throw new Error("The title needs at least one letter or number.");

	const numbers = index.snapshot.chapters.map((c) => c.number);
	const num = nextChapterNumber(numbers);
	const width = padWidth(settings.padding, num);
	const folder = normalizePath(settings.folders.chapters);
	const path = normalizePath(`${folder}/${chapterFileName(num, title, width)}.md`);

	if (app.vault.getAbstractFileByPath(path)) {
		throw new Error(`A note called "${path}" already exists.`);
	}

	await ensureFolder(app, folder);
	const file = await app.vault.create(path, "\n");

	// Let Obsidian write the YAML so titles with ":" or quotes are escaped properly.
	const plotline = input.plotline.trim();
	const existingPlotline = plotline ? index.findPlotline(plotline) : null;
	const pov = toFieldValue(index, input.pov, "character");
	await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
		fm.chapter = num;
		fm.title = title;
		if (plotline) fm.plotline = existingPlotline ? existingPlotline.name : plotline;
		if (pov) fm.pov = pov;
		fm.status = "idea";
	});
	return file;
}

/** Create Plotlines/<name>.md. Returns null if a note with that name already exists. */
export async function createPlotlineNote(
	app: App,
	settings: StoryLoomSettings,
	name: string
): Promise<TFile | null> {
	const clean = safeTitle(name);
	if (clean === "") return null;
	const folder = normalizePath(settings.folders.plotlines);
	const path = normalizePath(`${folder}/${clean}.md`);
	if (app.vault.getAbstractFileByPath(path)) return null;

	await ensureFolder(app, folder);
	return app.vault.create(
		path,
		"---\ntype: plotline\ncolor: \n---\n\nWhat is this plotline about? Who is in it, and where is it heading?\n"
	);
}
