/**
 * Who and what appears in a scene: characters, places, factions and lore.
 *
 * Something appears in a scene when it is
 * - a POV character or in the cast (inherited from the chapter, like the rest),
 * - the scene's place (`where`),
 * - linked in the scene's text ([[Mira]], [[Mira|her]], ![[Ashford]]), or
 * - named in the text by its note name or one of its aliases: whole words,
 *   any letter case ("Dor", "the captain", "Mira's"). A note with
 *   `match_case: true` only counts with the same capitals ("Hope", not "hope").
 *   Links, POV, cast and `where` always count, whatever the case.
 *
 * Text that isn't prose is skipped: the frontmatter, scene break lines,
 * %% comments %%, code blocks and `inline code`.
 *
 * Pure functions, no Obsidian imports, so they can be unit tested.
 */

import { normalizeKey } from "./parser";
import type { Appearance, AppearanceHow, EntityType, LinkOrText } from "./types";

/** The parts of an entity note the matcher needs. */
export interface MatchableEntity {
	path: string;
	name: string;
	type: EntityType;
	aliases: string[];
	/** Only count names in the text written with the same capitals. */
	matchCase?: boolean;
}

/** Squash spaces and line breaks, keeping letter case. */
function squash(s: string): string {
	return s.trim().replace(/\s+/g, " ");
}

/** Does this text (as found in a chapter) count as this entity's name? */
function nameMatches(e: MatchableEntity, found: string): boolean {
	if (!e.matchCase) return true;
	const text = squash(found);
	return [e.name, ...e.aliases].some((n) => squash(n) === text);
}

/** Names shorter than this are never searched for in the text (too many false hits). */
const MIN_NAME_LENGTH = 2;

export interface AppearanceMatcher {
	/** Lower-cased name or alias → the entities it could mean. */
	byName: Map<string, MatchableEntity[]>;
	/** Lower-cased note name → entities with that file name (for [[links]]). */
	byNoteName: Map<string, MatchableEntity[]>;
	/** One regex for every name and alias, longest first. Null if there are none. */
	regex: RegExp | null;
}

export function buildMatcher(entities: MatchableEntity[]): AppearanceMatcher {
	const byName = new Map<string, MatchableEntity[]>();
	const byNoteName = new Map<string, MatchableEntity[]>();
	const add = (map: Map<string, MatchableEntity[]>, key: string, e: MatchableEntity) => {
		const list = map.get(key) ?? [];
		if (!list.includes(e)) list.push(e);
		map.set(key, list);
	};
	for (const e of entities) {
		add(byNoteName, normalizeKey(e.name), e);
		for (const n of [e.name, ...e.aliases]) {
			const key = normalizeKey(n);
			if (key.length >= MIN_NAME_LENGTH) add(byName, key, e);
		}
	}

	const names = [...byName.keys()].sort((a, b) => b.length - a.length);
	if (names.length === 0) return { byName, byNoteName, regex: null };
	// Spaces inside a name match any run of spaces or a line break.
	const alts = names.map((n) => escapeRegex(n).replace(/ /g, "\\s+"));
	const regex = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${alts.join("|")})(?![\\p{L}\\p{N}_])`, "giu");
	return { byName, byNoteName, regex };
}

function escapeRegex(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// ---------------------------------------------------------------------------
// Prose: the text that is searched
// ---------------------------------------------------------------------------

const SCENE_BREAK = /^\s*%%\s*scene\b/i;

/**
 * The chapter's lines with everything that isn't prose blanked out, so line
 * numbers stay the same. `bodyStart` is the first line after the frontmatter.
 */
export function proseLines(lines: string[], bodyStart: number): string[] {
	const out: string[] = [];
	let fence: string | null = null;
	let inComment = false;
	lines.forEach((line, i) => {
		if (i < bodyStart) return out.push("");
		const fenceMatch = !inComment ? /^\s*(`{3,}|~{3,})/.exec(line) : null;
		if (fenceMatch) {
			const mark = fenceMatch[1];
			if (fence === null) fence = mark;
			else if (mark[0] === fence[0] && mark.length >= fence.length) fence = null;
			return out.push("");
		}
		if (fence !== null || SCENE_BREAK.test(line)) return out.push("");

		// Remove %% comments %%, which can span lines.
		let kept = "";
		let rest = line;
		while (rest.length) {
			const at = rest.indexOf("%%");
			if (at === -1) {
				if (!inComment) kept += rest;
				break;
			}
			if (!inComment) kept += rest.slice(0, at);
			inComment = !inComment;
			rest = rest.slice(at + 2);
		}
		out.push(kept.replace(/`[^`]*`/g, " "));
	});
	return out;
}

// ---------------------------------------------------------------------------
// Finding appearances
// ---------------------------------------------------------------------------

/** What a scene says outright about who is in it. */
export interface SceneFields {
	pov: LinkOrText[];
	cast: LinkOrText[];
	where: LinkOrText | null;
}

const LINK = /!?\[\[([^\]|#^]*)(?:[#^][^\]|]*)?(?:\|[^\]]*)?\]\]/g;

/**
 * Everyone and everything that appears in one scene, in a stable order:
 * POV first, then cast, place, and the rest by first appearance in the text.
 */
export function findAppearances(fields: SceneFields, prose: string, matcher: AppearanceMatcher): Appearance[] {
	const found = new Map<string, Appearance>();

	const note = (key: string, make: () => Omit<Appearance, "how" | "mentions">, how: AppearanceHow, mentions = 0) => {
		let a = found.get(key);
		if (!a) found.set(key, (a = { ...make(), how: [], mentions: 0 }));
		if (!a.how.includes(how)) a.how.push(how);
		a.mentions += mentions;
	};
	const noteEntity = (e: MatchableEntity, how: AppearanceHow, mentions = 0) =>
		note(e.path, () => ({ key: e.path, name: e.name, path: e.path, type: e.type }), how, mentions);

	// 1. Fields. A name with no note still counts (as a character, or a place for `where`).
	const fromField = (v: LinkOrText, how: AppearanceHow, type: EntityType) => {
		const key = normalizeKey(v.name);
		if (key === "") return;
		const matches = (matcher.byName.get(key) ?? matcher.byNoteName.get(key) ?? []).filter((e) => e.type === type);
		if (matches.length) for (const e of matches) noteEntity(e, how);
		else note(`name:${type}:${key}`, () => ({ key: `name:${type}:${key}`, name: v.name, path: null, type }), how);
	};
	for (const p of fields.pov) fromField(p, "pov", "character");
	for (const c of fields.cast) fromField(c, "cast", "character");
	if (fields.where) fromField(fields.where, "where", "place");

	// 2. Links. Taken out of the text afterwards so they aren't also counted as names.
	const withoutLinks = prose.replace(LINK, (_m, target: string) => {
		const name = target.split("/").pop() ?? "";
		for (const e of matcher.byNoteName.get(normalizeKey(name)) ?? []) noteEntity(e, "link", 1);
		return " ";
	});

	// 3. Names and aliases.
	if (matcher.regex) {
		matcher.regex.lastIndex = 0;
		for (const m of withoutLinks.matchAll(matcher.regex)) {
			const key = normalizeKey(m[0]);
			for (const e of matcher.byName.get(key) ?? []) {
				if (nameMatches(e, m[0])) noteEntity(e, "mention", 1);
			}
		}
	}

	return [...found.values()];
}
