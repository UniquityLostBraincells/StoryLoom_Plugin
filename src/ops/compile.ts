/**
 * Writing the compiled manuscript (stage 3, step 2).
 *
 * Chapters are only read (vault.read), never changed. The only file written
 * is the manuscript in the Manuscript folder.
 */

import { App, TFile, normalizePath } from "obsidian";
import type { StoryLoomSettings } from "../settings";
import type { StoryIndex } from "../model/index";
import { compileManuscript, inScope, manuscriptFileName, type CompileScope } from "../model/compile";
import type { Chapter } from "../model/types";

/** The story title: from settings, or the vault's name. */
export function storyTitle(app: App, settings: StoryLoomSettings): string {
	return settings.storyTitle.trim() || app.vault.getName();
}

/** Where the manuscript is saved: "Manuscript/<story title>.md". */
export function manuscriptPath(app: App, settings: StoryLoomSettings): string {
	const name = manuscriptFileName(storyTitle(app, settings), manuscriptFileName(app.vault.getName(), "Manuscript"));
	return normalizePath(`${settings.folders.manuscript}/${name}.md`);
}

/** "<path> 2.md", "<path> 3.md"…: the first that doesn't exist yet. */
export function freeCopyPath(app: App, path: string): string {
	const base = path.replace(/\.md$/i, "");
	for (let n = 2; ; n++) {
		const candidate = `${base} ${n}.md`;
		if (!app.vault.getAbstractFileByPath(candidate)) return candidate;
	}
}

/** The chapters a compile would include, in reading order. */
export function chaptersInScope(index: StoryIndex, scope: CompileScope): Chapter[] {
	return index.snapshot.chapters.filter((c) => inScope(c.status, scope));
}

export interface CompileResult {
	path: string;
	file: TFile;
	chapters: number;
	words: number;
}

/**
 * Compile the chapters in `scope` and save the manuscript.
 * "replace" overwrites the manuscript file if it exists; "copy" saves beside it.
 */
export async function writeManuscript(
	app: App,
	settings: StoryLoomSettings,
	index: StoryIndex,
	scope: CompileScope,
	mode: "replace" | "copy"
): Promise<CompileResult> {
	const chapters = chaptersInScope(index, scope);
	if (chapters.length === 0) throw new Error("There are no chapters to compile.");

	const parts = [];
	for (const c of chapters) {
		const file = app.vault.getAbstractFileByPath(c.path);
		if (!(file instanceof TFile)) throw new Error(`Couldn't find the chapter "${c.path}".`);
		parts.push({ number: c.readerNumber, title: c.title, interlude: c.interlude, text: await app.vault.read(file) });
	}
	const content = compileManuscript(parts);

	let path = manuscriptPath(app, settings);
	const existing = app.vault.getAbstractFileByPath(path);
	if (existing && mode === "copy") path = freeCopyPath(app, path);

	// Never write over a chapter, whatever the folder settings say.
	const target = app.vault.getAbstractFileByPath(path);
	if (target instanceof TFile && index.isChapter(target)) {
		throw new Error(`"${path}" is a chapter. Choose a different Manuscript folder in settings.`);
	}

	const folder = settings.folders.manuscript;
	if (!app.vault.getAbstractFileByPath(folder)) await app.vault.createFolder(folder);

	let file: TFile;
	if (target instanceof TFile) {
		await app.vault.modify(target, content);
		file = target;
	} else if (target) {
		throw new Error(`"${path}" is a folder, not a note.`);
	} else {
		file = await app.vault.create(path, content);
	}
	return { path, file, chapters: chapters.length, words: chapters.reduce((n, c) => n + c.words, 0) };
}
