/**
 * Merging, splitting and unlinking plotlines. These only change the
 * `continues_from:` property of plotline notes (and may create a new plotline
 * note). Scenes, chapters and note text are never touched.
 */

import { App, TFile } from "obsidian";
import type { StoryIndex } from "../model/index";
import { normalizeKey, parseLinkList } from "../model/parser";
import type { StoryLoomSettings } from "../settings";
import { createPlotlineNote } from "./chapters";
import { safeTitle } from "../model/format";

/** The plotline note for a name (or alias), creating it if there is none. */
async function plotlineFile(
	app: App,
	settings: StoryLoomSettings,
	index: StoryIndex,
	name: string
): Promise<{ file: TFile; name: string }> {
	const existing = index.findPlotline(name);
	if (existing) {
		const f = app.vault.getAbstractFileByPath(existing.path);
		if (f instanceof TFile) return { file: f, name: existing.name };
	}
	const created = await createPlotlineNote(app, settings, index, name);
	if (created) return { file: created, name: created.basename };
	// A note with that file name exists but isn't indexed yet (just made, or no type).
	const path = `${settings.folders.plotlines}/${safeTitle(name)}.md`;
	const f = app.vault.getAbstractFileByPath(path);
	if (f instanceof TFile) return { file: f, name: f.basename };
	throw new Error(`Couldn't find or create a plotline note for "${name}".`);
}

/** Read `continues_from` as display names, keeping links as [[links]]. */
function readFrom(fm: Record<string, unknown>): string[] {
	return parseLinkList(fm.continues_from).map((l) => (l.isLink ? `[[${l.target}]]` : l.name));
}

/** The plain name inside "[[Name]]" or "Name". */
function bareName(entry: string): string {
	return entry.replace(/^\[\[/, "").replace(/\]\]$/, "").split("|")[0].split("/").pop() ?? entry;
}

/**
 * Make `child` continue from each of `parents`. Existing links are kept.
 * Several parents = a merge; call once per branch for a split.
 */
export async function linkPlotlines(
	app: App,
	settings: StoryLoomSettings,
	index: StoryIndex,
	parents: string[],
	child: string
): Promise<void> {
	const target = await plotlineFile(app, settings, index, child);
	const parentNames: string[] = [];
	for (const p of parents) {
		const { name } = await plotlineFile(app, settings, index, p);
		if (normalizeKey(name) !== normalizeKey(target.name)) parentNames.push(name);
	}
	if (parentNames.length === 0) return;

	await app.fileManager.processFrontMatter(target.file, (fm: Record<string, unknown>) => {
		const list = readFrom(fm);
		const have = new Set(list.map((e) => normalizeKey(bareName(e))));
		for (const name of parentNames) {
			if (!have.has(normalizeKey(name))) {
				list.push(`[[${name}]]`);
				have.add(normalizeKey(name));
			}
		}
		fm.continues_from = list;
	});
}

/** Stop `child` continuing from `parent`. Removes the property when nothing is left. */
export async function unlinkPlotlines(app: App, index: StoryIndex, parent: string, child: string): Promise<void> {
	const childNote = index.findPlotline(child);
	const file = childNote ? app.vault.getAbstractFileByPath(childNote.path) : null;
	if (!(file instanceof TFile)) return;
	const parentNote = index.findPlotline(parent);
	const drop = new Set([normalizeKey(parent), ...(parentNote ? [parentNote.key, ...parentNote.aliases.map(normalizeKey)] : [])]);

	await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
		const list = readFrom(fm).filter((e) => !drop.has(normalizeKey(bareName(e))));
		if (list.length) fm.continues_from = list;
		else delete fm.continues_from;
	});
}
