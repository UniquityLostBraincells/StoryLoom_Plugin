/**
 * Which characters share scenes, and how many.
 *
 * Two characters are "together" in a scene when both appear in it in any way
 * (POV, cast, linked or named; see appearances.ts). Each pair also counts the
 * scenes where both are actually there, i.e. POV or cast, as opposed to only
 * being linked or talked about. The graph can use either number.
 *
 * Pure functions, no Obsidian imports, so they can be unit tested.
 */

import type { Appearance, CharacterPair, PairMember, SceneRef } from "./types";

/** The parts of a chapter this needs. */
export interface ChapterLike {
	path: string;
	scenes: { index: number; appearances: Appearance[] }[];
}

const isThere = (a: Appearance) => a.how.includes("pov") || a.how.includes("cast");

/** Every pair of characters that shares at least one scene, most shared scenes first. */
export function findPairs(chapters: ChapterLike[]): CharacterPair[] {
	const pairs = new Map<string, CharacterPair>();

	for (const chapter of chapters) {
		for (const scene of chapter.scenes) {
			const people = scene.appearances.filter((a) => a.type === "character");
			for (let i = 0; i < people.length; i++) {
				for (let j = i + 1; j < people.length; j++) {
					const [x, y] = order(people[i], people[j]);
					const id = `${x.key}\u0000${y.key}`;
					let pair = pairs.get(id);
					if (!pair) pairs.set(id, (pair = { a: member(x), b: member(y), scenes: [], present: 0 }));
					const ref: SceneRef = { chapterPath: chapter.path, sceneIndex: scene.index };
					pair.scenes.push(ref);
					if (isThere(x) && isThere(y)) pair.present++;
				}
			}
		}
	}

	return [...pairs.values()].sort(
		(p, q) =>
			q.scenes.length - p.scenes.length ||
			q.present - p.present ||
			p.a.name.localeCompare(q.a.name) ||
			p.b.name.localeCompare(q.b.name)
	);
}

/** The pairs one character is part of, with the other person first. */
export function pairsOf(pairs: CharacterPair[], key: string): { other: PairMember; pair: CharacterPair }[] {
	const out: { other: PairMember; pair: CharacterPair }[] = [];
	for (const pair of pairs) {
		if (pair.a.key === key) out.push({ other: pair.b, pair });
		else if (pair.b.key === key) out.push({ other: pair.a, pair });
	}
	return out;
}

/** Same two people always in the same order, so a pair is counted once. */
function order(x: Appearance, y: Appearance): [Appearance, Appearance] {
	const c = x.name.localeCompare(y.name) || x.key.localeCompare(y.key);
	return c <= 0 ? [x, y] : [y, x];
}

function member(a: Appearance): PairMember {
	return { key: a.key, name: a.name, path: a.path };
}
