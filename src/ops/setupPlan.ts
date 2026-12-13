/**
 * Decides what "Set up this story" creates. Pure (no Obsidian imports) so it
 * can be unit tested; ops/setup.ts does the actual creating.
 *
 * Setup only creates the story folders that are missing. It never creates
 * notes and never touches anything that already exists (any letter case).
 */

import type { FolderKey } from "../settings";

export interface SetupState {
	folders: Record<FolderKey, string>;
	/** True if a file or folder exists at this path (compare case-insensitively). */
	exists: (path: string) => boolean;
}

/** The folders setup creates, in a friendly order. */
const FOLDER_ORDER: FolderKey[] = ["chapters", "plotlines", "characters", "places", "factions", "lore", "manuscript"];

/** The missing folders to create. */
export function planSetup(state: SetupState): string[] {
	const out: string[] = [];
	for (const key of FOLDER_ORDER) {
		const path = state.folders[key];
		if (path && !state.exists(path) && !out.includes(path)) out.push(path);
	}
	return out;
}
