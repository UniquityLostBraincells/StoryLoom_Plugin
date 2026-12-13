/**
 * Works out what a chapter reorder has to change: new chapter numbers and new
 * file names. Pure functions, no Obsidian imports, so they can be unit tested.
 * `renumber.ts` carries the plan out.
 */

import { chapterFileName, padWidth } from "../model/format";
import type { PaddingMode } from "../settings";

export interface ReorderItem {
	path: string;
	number: number | null;
	title: string;
}

export interface ReorderChange {
	path: string;
	/** The chapter number after the reorder. */
	number: number;
	/** True if the `chapter:` value has to change. */
	numberChanged: boolean;
	/** Where the file ends up. Equal to `path` if it keeps its name. */
	newPath: string;
}

/**
 * The numbers to hand out, in reading order. Reuses the numbers the story
 * already has (so a book numbered 2, 3, 5 stays 2, 3, 5), fixes duplicates by
 * bumping them up, and gives unnumbered chapters the next free numbers.
 */
export function numbersForReorder(current: (number | null)[]): number[] {
	const sorted = current.filter((n): n is number => n !== null && n >= 1).sort((a, b) => a - b);
	const out: number[] = [];
	let prev = 0;
	for (const n of sorted) {
		prev = Math.max(n, prev + 1);
		out.push(prev);
	}
	while (out.length < current.length) out.push(++prev);
	return out;
}

/** "Chapters/07 Old.md" → "Chapters" ("" for the vault root). */
export function folderOf(path: string): string {
	const i = path.lastIndexOf("/");
	return i === -1 ? "" : path.slice(0, i);
}

function joinPath(folder: string, name: string): string {
	return folder === "" ? name : `${folder}/${name}`;
}

/**
 * Given every chapter in its new reading order, list the chapters whose number
 * or file name has to change. Chapters that are already right are left out.
 */
export function planReorder(ordered: ReorderItem[], padding: PaddingMode): ReorderChange[] {
	const numbers = numbersForReorder(ordered.map((c) => c.number));
	const width = padWidth(padding, Math.max(0, ...numbers));
	const changes: ReorderChange[] = [];
	ordered.forEach((c, i) => {
		const number = numbers[i];
		const newPath = joinPath(folderOf(c.path), `${chapterFileName(number, c.title, width)}.md`);
		const numberChanged = c.number !== number;
		if (numberChanged || newPath !== c.path) changes.push({ path: c.path, number, numberChanged, newPath });
	});
	return changes;
}

/** Move the item at `from` so it sits just before the item that was at `before` (or at the end if `before` is the length). */
export function moveItem<T>(items: T[], from: number, before: number): T[] {
	const out = items.slice();
	const [item] = out.splice(from, 1);
	out.splice(before > from ? before - 1 : before, 0, item);
	return out;
}

/** A temporary name in the same folder, used so two files can swap names safely. */
export function tempPathFor(path: string, i: number): string {
	return joinPath(folderOf(path), `story-loom-moving-${i}.md`);
}
