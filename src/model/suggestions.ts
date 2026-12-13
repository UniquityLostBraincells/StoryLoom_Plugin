/**
 * Relationship suggestions: "Mira and Sela are both there in 4 scenes. Name this
 * relationship?" A pair is suggested when they are both there (POV or cast) in
 * enough scenes, have no family tie or named relationship yet, at least one of
 * them has a note to save the name in, and the writer hasn't dismissed it.
 *
 * Pure functions, no Obsidian imports, so they can be unit tested.
 */

import type { FamilyTie } from "./relations";
import type { CharacterPair, PairMember } from "./types";

export interface Suggestion {
	/** Stable id for the pair, used to remember dismissals. */
	id: string;
	a: PairMember;
	b: PairMember;
	/** Scenes with both there. */
	present: number;
	/** Shared scenes of any kind. */
	scenes: number;
}

/** The same id whichever way round the two are given. */
export function suggestionId(a: string, b: string): string {
	return a < b ? `${a}\n${b}` : `${b}\n${a}`;
}

export function findSuggestions(
	pairs: CharacterPair[],
	ties: FamilyTie[],
	minPresent: number,
	dismissed: string[]
): Suggestion[] {
	const tied = new Set(ties.map((t) => suggestionId(t.from.key, t.to.key)));
	const skip = new Set(dismissed);
	const out: Suggestion[] = [];
	for (const p of pairs) {
		const id = suggestionId(p.a.key, p.b.key);
		if (p.present < Math.max(1, minPresent) || tied.has(id) || skip.has(id)) continue;
		if (p.a.path === null && p.b.path === null) continue; // nowhere to save a name
		out.push({ id, a: p.a, b: p.b, present: p.present, scenes: p.scenes.length });
	}
	return out.sort((x, y) => y.present - x.present || y.scenes - x.scenes || x.a.name.localeCompare(y.a.name));
}

/** Labels offered when naming a relationship. Any other text is fine too. */
export const SUGGESTED_LABELS = ["friend", "best friend", "ally", "rival", "enemy", "partner", "lover", "mentor", "student", "guardian", "ward"];

/** A label safe to write as "label: [[Name]]": no colons, brackets or line breaks. */
export function cleanLabel(label: string): string {
	return label.replace(/[:[\]\r\n]+/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * The new value for a note's `relationships:` property after adding
 * "<label>: [[name]]". Keeps whatever is there:
 * - nothing    → a list with the new line
 * - a list     → the list plus the new line
 * - one line   → a list of the old line and the new one
 * - a map      → the map with the name added under that label
 */
export function addRelationship(value: unknown, label: string, name: string): unknown {
	const clean = cleanLabel(label);
	const link = `[[${name}]]`;
	const line = `${clean}: ${link}`;
	if (value === undefined || value === null || value === "") return [line];
	if (Array.isArray(value)) return [...value, line];
	if (typeof value === "string") return [value, line];
	if (typeof value === "object") {
		const map = { ...(value as Record<string, unknown>) };
		const existing = map[clean];
		if (existing === undefined || existing === null || existing === "") map[clean] = link;
		else map[clean] = Array.isArray(existing) ? [...existing, link] : [existing, link];
		return map;
	}
	return [line];
}
