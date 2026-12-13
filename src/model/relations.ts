/**
 * Family relationships and factions, read from character and faction notes.
 *
 * Family is written on one side only, in a character note:
 *
 *     family:
 *       sister: "[[Mira]]"
 *       parents: ["[[Aldric]]", "[[Wenna]]"]
 *
 * (or as a list of "label: name" lines, which Obsidian's Properties panel can edit:
 *  `family: ["sister: [[Mira]]"]`). The other side is worked out, never written:
 * Mira's note stays as it is, and the plugin knows Dorian is her sibling.
 * Opposite labels are always neutral (sibling, parent, child, spouse...).
 *
 * Factions: `faction:` on a character (one or a list), and `leader:` on a
 * faction note. Everyone in the same faction is linked through it.
 *
 * Pure functions, no Obsidian imports, so they can be unit tested.
 */

import { normalizeKey, parseLinkList, parseLinkOrText } from "./parser";
import type { EntityType, LinkOrText, PairMember } from "./types";

// ---------------------------------------------------------------------------
// Labels and their opposites
// ---------------------------------------------------------------------------

/** Word → [group, what the other side is called]. Groups tell two labels for the same tie apart. */
const KIN: Record<string, [string, string]> = {};
const add = (words: string[], group: string, opposite: string) => {
	for (const w of words) KIN[w] = [group, opposite];
};
add(["father", "mother", "parent", "dad", "mum", "mom", "papa", "mama"], "parent", "child");
add(["son", "daughter", "child", "kid"], "child", "parent");
add(["brother", "sister", "sibling", "bro", "sis"], "sibling", "sibling");
add(["twin"], "twin", "twin");
add(["husband", "wife", "spouse"], "spouse", "spouse");
add(["fiance", "fiancé", "fiancee", "fiancée", "betrothed"], "betrothed", "betrothed");
add(["grandfather", "grandmother", "grandparent", "grandpa", "grandma"], "grandparent", "grandchild");
add(["grandson", "granddaughter", "grandchild"], "grandchild", "grandparent");
add(["uncle", "aunt", "aunt or uncle"], "aunt-uncle", "niece or nephew");
add(["nephew", "niece", "niece or nephew"], "niece-nephew", "aunt or uncle");
add(["cousin"], "cousin", "cousin");
add(["guardian"], "guardian", "ward");
add(["ward"], "ward", "guardian");
add(["mentor", "teacher"], "mentor", "student");
add(["student", "apprentice", "pupil"], "student", "mentor");
for (const w of ["partner", "lover", "friend", "best friend", "enemy", "rival", "ally"]) add([w], w, w);

const PLURALS: Record<string, string> = { children: "child", kids: "child", parents: "parent" };

/**
 * "half-brother" → { group: "half-sibling", opposite: "half-sibling" }
 * "mother-in-law" → { group: "parent-in-law", opposite: "child-in-law" }
 * "great-grandmother" → { group: "great-grandparent", opposite: "great-grandchild" }
 * Unknown labels ("sworn sword") → null.
 */
export function oppositeOf(label: string): { group: string; opposite: string } | null {
	let s = label.trim().toLowerCase().replace(/[_]+/g, " ").replace(/\s+/g, " ");
	let suffix = "";
	const inLaw = /[\s-]in[\s-]law$/.exec(s);
	if (inLaw) {
		suffix = "-in-law";
		s = s.slice(0, inLaw.index);
	}
	let prefix = "";
	for (let m; (m = /^(step|half|great)[\s-]?/.exec(s)) && KIN[s] === undefined; ) {
		prefix += `${m[1]}-`;
		s = s.slice(m[0].length);
	}
	const base = KIN[s] ?? KIN[PLURALS[s] ?? ""] ?? (s.endsWith("s") ? KIN[s.slice(0, -1)] : undefined);
	if (!base) return null;
	return { group: prefix + base[0] + suffix, opposite: prefix + base[1] + suffix };
}

/** "parents" → "parent", "children" → "child": each tie is about one person. Other labels are kept. */
export function singularLabel(label: string): string {
	const t = label.trim();
	if (/children$/i.test(t)) return t.slice(0, -3);
	if (/s$/i.test(t) && oppositeOf(t.slice(0, -1))) return t.slice(0, -1);
	return t;
}

// ---------------------------------------------------------------------------
// Reading notes
// ---------------------------------------------------------------------------

/** The parts of an entity note this needs. */
export interface RelationEntity {
	path: string;
	name: string;
	type: EntityType;
	aliases: string[];
	frontmatter: Record<string, unknown>;
}

/** A family tie as written in one note: `to` is `from`'s <label>. */
export interface FamilyTie {
	/** The note it's written in. */
	from: PairMember;
	to: PairMember;
	/** As written, e.g. "sister". */
	label: string;
	/** What `from` is to `to`, e.g. "sibling". Null for labels the plugin doesn't know. */
	opposite: string | null;
	/** Lets two labels for the same tie be recognised ("brother" and "sister" are both "sibling"). */
	group: string | null;
}

export interface FactionMember {
	member: PairMember;
	leader: boolean;
}

export interface Faction {
	/** The note's path, or "name:faction:<name>" for a faction with no note. */
	key: string;
	name: string;
	path: string | null;
	members: FactionMember[];
}

/** One family label and its names, from the map or list forms of `family`. */
function familyEntries(value: unknown): [string, LinkOrText[]][] {
	const out: [string, LinkOrText[]][] = [];
	if (value && typeof value === "object" && !Array.isArray(value)) {
		for (const [label, v] of Object.entries(value as Record<string, unknown>)) out.push([label, parseLinkList(v)]);
	} else if (Array.isArray(value) || typeof value === "string") {
		for (const item of Array.isArray(value) ? value : [value]) {
			if (typeof item !== "string") continue;
			const m = /^\s*([^:[\]]+?)\s*:\s*(.+)$/.exec(item);
			if (m) out.push([m[1], parseLinkList(m[2])]);
		}
	}
	return out.filter(([label, names]) => label.trim() !== "" && names.length > 0);
}

/** Finds the note a name or link means, or makes a member with no note. */
function makeResolver(entities: RelationEntity[], type: EntityType) {
	const byKey = new Map<string, RelationEntity>();
	const pool = entities.filter((e) => e.type === type);
	for (const e of pool) for (const a of e.aliases) if (!byKey.has(normalizeKey(a))) byKey.set(normalizeKey(a), e);
	for (const e of pool) byKey.set(normalizeKey(e.name), e); // names win over aliases
	return (v: LinkOrText): PairMember | null => {
		const key = normalizeKey(v.name);
		if (key === "") return null;
		const e = byKey.get(key);
		return e ? { key: e.path, name: e.name, path: e.path } : { key: `name:${type}:${key}`, name: v.name, path: null };
	};
}

/** Family ties, from `family:` in character notes. */
export function findFamily(entities: RelationEntity[]): FamilyTie[] {
	return findTies(entities, "family");
}

/**
 * Other named relationships (friend, rival, mentor...), from `relationships:` in
 * character notes. Same format and rules as `family:`, kept apart so the graph
 * can draw them differently.
 */
export function findRelationships(entities: RelationEntity[]): FamilyTie[] {
	return findTies(entities, "relationships");
}

function findTies(entities: RelationEntity[], field: "family" | "relationships"): FamilyTie[] {
	const resolve = makeResolver(entities, "character");
	const ties: FamilyTie[] = [];
	for (const e of entities) {
		if (e.type !== "character") continue;
		const from: PairMember = { key: e.path, name: e.name, path: e.path };
		for (const [rawLabel, names] of familyEntries(e.frontmatter[field])) {
			const label = singularLabel(rawLabel);
			const known = oppositeOf(label);
			for (const n of names) {
				const to = resolve(n);
				if (!to || to.key === from.key) continue;
				ties.push({ from, to, label, opposite: known?.opposite ?? null, group: known?.group ?? null });
			}
		}
	}
	return ties;
}

export function findFactions(entities: RelationEntity[]): Faction[] {
	const resolveCharacter = makeResolver(entities, "character");
	const resolveFaction = makeResolver(entities, "faction");
	const factions = new Map<string, Faction>();
	const factionFor = (v: LinkOrText): Faction | null => {
		const f = resolveFaction(v);
		if (!f) return null;
		let faction = factions.get(f.key);
		if (!faction) factions.set(f.key, (faction = { key: f.key, name: f.name, path: f.path, members: [] }));
		return faction;
	};
	const join = (faction: Faction, member: PairMember, leader: boolean) => {
		const existing = faction.members.find((m) => m.member.key === member.key);
		if (existing) existing.leader ||= leader;
		else faction.members.push({ member, leader });
	};

	for (const e of entities) {
		if (e.type === "faction") {
			const faction = factionFor({ name: e.name, isLink: true, target: e.name })!;
			for (const l of parseLinkList(e.frontmatter.leader)) {
				const leader = resolveCharacter(l);
				if (leader) join(faction, leader, true);
			}
		} else if (e.type === "character") {
			const me: PairMember = { key: e.path, name: e.name, path: e.path };
			for (const f of parseLinkList(e.frontmatter.faction)) {
				const faction = factionFor(f);
				if (faction) join(faction, me, false);
			}
		}
	}

	const list = [...factions.values()];
	for (const f of list) f.members.sort((a, b) => Number(b.leader) - Number(a.leader) || a.member.name.localeCompare(b.member.name));
	return list.sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------
// One character's view
// ---------------------------------------------------------------------------

export interface FamilyView {
	other: PairMember;
	/**
	 * What `other` is to this character: "sister" (written here) or "sibling"
	 * (worked out from the other note). Null when the other note uses a label
	 * the plugin can't turn round; then `theirLabel` says what this character is to them.
	 */
	label: string | null;
	/** For labels that can't be turned round: this character is `other`'s <theirLabel>. */
	theirLabel: string | null;
	/** True if written in this character's own note. */
	written: boolean;
}

/** Everyone this character is related to, from both sides. What the note itself says wins. */
export function familyOf(ties: FamilyTie[], key: string): FamilyView[] {
	const out: FamilyView[] = [];
	// Ties already listed, as "<other key> <group or label>", so each is shown once.
	const seen = new Set<string>();

	// 1. What this character's own note says.
	for (const t of ties) {
		if (t.from.key !== key) continue;
		const id = `${t.to.key} ${t.group ?? t.label.toLowerCase()}`;
		if (seen.has(id)) continue;
		seen.add(id);
		out.push({ other: t.to, label: t.label, theirLabel: null, written: true });
	}

	// 2. What other notes say about this character, turned round.
	//    Skipped if this note already says it ("brother: Dorian" here, "sister: Mira" there).
	for (const t of ties) {
		if (t.to.key !== key) continue;
		if (t.opposite) {
			const id = `${t.from.key} ${oppositeOf(t.opposite)?.group ?? t.opposite}`;
			if (seen.has(id)) continue;
			seen.add(id);
			out.push({ other: t.from, label: t.opposite, theirLabel: null, written: false });
		} else {
			const id = `${t.from.key} of:${t.label.toLowerCase()}`;
			if (seen.has(id)) continue;
			seen.add(id);
			out.push({ other: t.from, label: null, theirLabel: t.label, written: false });
		}
	}
	return out;
}

/** The factions a character belongs to. */
export function factionsOf(factions: Faction[], key: string): { faction: Faction; leader: boolean }[] {
	const out: { faction: Faction; leader: boolean }[] = [];
	for (const f of factions) {
		const m = f.members.find((x) => x.member.key === key);
		if (m) out.push({ faction: f, leader: m.leader });
	}
	return out;
}
