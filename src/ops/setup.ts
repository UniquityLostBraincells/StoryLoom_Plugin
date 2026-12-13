/**
 * "Set up this story": creates the missing story folders.
 * Only ever creates; never overwrites, moves or deletes anything.
 */

import type { App } from "obsidian";
import type { StoryLoomSettings } from "../settings";
import { ensureFolder } from "./chapters";
import { planSetup } from "./setupPlan";

export interface SetupResult {
	createdFolders: string[];
	errors: string[];
}

/** True if a file or folder exists at this path, ignoring letter case. */
function makeExists(app: App): (path: string) => boolean {
	const all = new Set(app.vault.getAllLoadedFiles().map((f) => f.path.toLowerCase()));
	return (path) => all.has(path.toLowerCase());
}

export async function runSetup(app: App, settings: StoryLoomSettings): Promise<SetupResult> {
	const result: SetupResult = { createdFolders: [], errors: [] };
	for (const folder of planSetup({ folders: settings.folders, exists: makeExists(app) })) {
		try {
			await ensureFolder(app, folder);
			result.createdFolders.push(folder);
		} catch (e) {
			result.errors.push(`Folder "${folder}": ${e instanceof Error ? e.message : String(e)}`);
		}
	}
	return result;
}

/** True if none of the story folders exist yet, i.e. a brand-new vault for Story Loom. */
export function hasNoStoryFolders(app: App, settings: StoryLoomSettings): boolean {
	const exists = makeExists(app);
	const f = settings.folders;
	return [f.chapters, f.plotlines, f.characters, f.places, f.factions, f.lore].every((p) => !exists(p));
}
