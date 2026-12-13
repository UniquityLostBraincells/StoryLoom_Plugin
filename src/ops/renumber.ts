/**
 * Reorder chapters: write the new `chapter:` numbers and rename the files.
 *
 * Only frontmatter and file names change. Frontmatter goes through
 * processFrontMatter (which never touches the body) and renames go through
 * fileManager.renameFile (which updates links to the file).
 */

import { App, TFile } from "obsidian";
import type { Chapter } from "../model/types";
import type { StoryLoomSettings } from "../settings";
import { type ReorderChange, planReorder, tempPathFor } from "./renumberPlan";

export interface ReorderResult {
	changes: ReorderChange[];
	renamed: number;
	errors: string[];
}

/**
 * Give the chapters numbers and file names that match `ordered` (all chapters,
 * in their new reading order).
 */
export async function applyReorder(app: App, settings: StoryLoomSettings, ordered: Chapter[]): Promise<ReorderResult> {
	const changes = planReorder(ordered, settings.padding);
	const errors: string[] = [];
	if (changes.length === 0) return { changes, renamed: 0, errors };

	// Look everything up first, and stop before changing anything if a new name
	// is taken by a file that isn't part of this reorder.
	const moving = new Set(changes.map((c) => c.path.toLowerCase()));
	const files = new Map<string, TFile>();
	for (const c of changes) {
		const file = app.vault.getAbstractFileByPath(c.path);
		if (!(file instanceof TFile)) throw new Error(`Couldn't find "${c.path}". Try again in a moment.`);
		files.set(c.path, file);
		if (c.newPath !== c.path && !moving.has(c.newPath.toLowerCase()) && app.vault.getAbstractFileByPath(c.newPath)) {
			throw new Error(`A note called "${c.newPath}" already exists, so nothing was changed.`);
		}
	}

	// 1. Chapter numbers in frontmatter.
	for (const c of changes) {
		if (!c.numberChanged) continue;
		try {
			await app.fileManager.processFrontMatter(files.get(c.path)!, (fm: Record<string, unknown>) => {
				fm.chapter = c.number;
			});
		} catch (e) {
			errors.push(`Couldn't update the number in "${c.path}": ${message(e)}`);
		}
	}

	// 2. File names, in two passes so files can swap names: first every file
	// moves to a temporary name, then to its final name.
	const renames = changes.filter((c) => c.newPath !== c.path);
	const parked: { file: TFile; change: ReorderChange }[] = [];
	for (const [i, c] of renames.entries()) {
		const file = files.get(c.path)!;
		try {
			await app.fileManager.renameFile(file, freeTempPath(app, c.path, i));
			parked.push({ file, change: c });
		} catch (e) {
			errors.push(`Couldn't rename "${c.path}": ${message(e)}`);
		}
	}
	let renamed = 0;
	for (const { file, change } of parked) {
		try {
			await app.fileManager.renameFile(file, change.newPath);
			renamed++;
		} catch (e) {
			errors.push(`Couldn't rename "${file.path}" to "${change.newPath}": ${message(e)}`);
		}
	}

	return { changes, renamed, errors };
}

function freeTempPath(app: App, path: string, i: number): string {
	let n = i;
	let p = tempPathFor(path, n);
	while (app.vault.getAbstractFileByPath(p)) p = tempPathFor(path, (n += 1000));
	return p;
}

function message(e: unknown): string {
	return e instanceof Error ? e.message : String(e);
}
