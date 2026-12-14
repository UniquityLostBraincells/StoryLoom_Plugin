import type { Faction, FamilyTie } from "./relations";

/**
 * The shapes of the data Story Loom works out from your notes.
 *
 * Nothing in here is stored anywhere: it is rebuilt from the Markdown files
 * every time they change. Later stages (relationship graph, reports, time)
 * reuse these same types.
 */

export type ChapterStatus = "idea" | "draft" | "done";

export const CHAPTER_STATUSES: readonly ChapterStatus[] = ["idea", "draft", "done"];

export type EntityType = "character" | "place" | "faction" | "lore";

export const ENTITY_TYPES: readonly EntityType[] = ["character", "place", "faction", "lore"];

/**
 * A value that can be written either as plain text (`The Rebellion`)
 * or as a wikilink (`[[The Rebellion]]`, `[[Folder/Mira|Mira]]`).
 */
export interface LinkOrText {
	/** What to match against note names: the link target's file name, or the plain text. */
	name: string;
	/** True if it was written as a wikilink. */
	isLink: boolean;
	/** The full link target (may include a folder), or the plain text. */
	target: string;
}

/** The fields a scene break can set. Every one is optional. */
export interface SceneOverrides {
	plotline?: LinkOrText;
	/** One or more point-of-view characters. Never an empty list. */
	pov?: LinkOrText[];
	/** Characters who appear in the scene. Never an empty list. */
	cast?: LinkOrText[];
	where?: LinkOrText;
	title?: string;
}

/** A scene break line found in a chapter body. */
export interface SceneBreak {
	/** 0-based line number in the whole file (frontmatter included). */
	line: number;
	overrides: SceneOverrides;
}

export interface Scene {
	/** Path of the chapter file this scene is in. */
	chapterPath: string;
	/** 0 for the text before the first scene break, then 1, 2, ... */
	index: number;
	/** 0-based line in the file where the scene starts (the break line, or the first body line). */
	line: number;
	/** The scene's own title, if its break line set one. */
	title: string | null;
	/** Text of the `> [!summary]` block at the start of the scene, if there is one. Never inherited. */
	summary: string | null;
	/** Plotline after inheriting from the chapter. Null if neither sets one. */
	plotline: LinkOrText | null;
	/** Lower-cased key of the matching plotline note, or null if no note matches. */
	plotlineKey: string | null;
	/** Point-of-view characters. Empty if none is set. */
	pov: LinkOrText[];
	/** Characters who appear (`cast`). Empty if none is set. */
	cast: LinkOrText[];
	where: LinkOrText | null;
	/** Scenes share their chapter's status. */
	status: ChapterStatus;
	/** Characters, places, factions and lore that appear in this scene (stage 2). */
	appearances: Appearance[];
	/** Words of prose in the scene: no properties, scene break line, comments, code or summary (stage 3). */
	words: number;
}

/**
 * How something got into a scene:
 * pov / cast / where = set in the chapter or scene break,
 * link = [[linked]] in the text, mention = named in the text (name or alias).
 */
export type AppearanceHow = "pov" | "cast" | "where" | "link" | "mention";

export interface Appearance {
	/** The note's path, or "name:<type>:<name>" for a name with no note. */
	key: string;
	/** The note's name, or the name as written when there is no note. */
	name: string;
	/** Null if no note matches (e.g. `pov: Mira` with no Mira note). */
	path: string | null;
	type: EntityType;
	/** Every way it appears, in the order found. */
	how: AppearanceHow[];
	/** How many times it is linked or named in the scene's text. */
	mentions: number;
}

export interface Chapter {
	path: string;
	basename: string;
	/** From `chapter:` in frontmatter, or the number at the start of the file name. Null if neither. */
	number: number | null;
	/** From `title:` in frontmatter, or the file name without its number. */
	title: string;
	status: ChapterStatus;
	plotline: LinkOrText | null;
	/** Point-of-view characters. Empty if none is set. */
	pov: LinkOrText[];
	/** Characters who appear (`cast`). Empty if none is set. */
	cast: LinkOrText[];
	where: LinkOrText | null;
	/** `interlude: true`: shown as "Interlude: Title", and skipped when numbering chapters for readers. */
	interlude: boolean;
	/**
	 * The number readers see: the chapter number minus the interludes before it
	 * (Chapter 7, Interlude, Chapter 8 for files 07, 08, 09). Null for interludes
	 * and unnumbered chapters.
	 */
	readerNumber: number | null;
	/** Always at least one scene. */
	scenes: Scene[];
	/** True if another chapter has the same number. */
	duplicateNumber: boolean;
	/** Total words in the chapter's scenes (stage 3). */
	words: number;
}

export interface Plotline {
	path: string;
	/** The note's file name. */
	name: string;
	/** Lower-cased name, used for matching. */
	key: string;
	aliases: string[];
	/** CSS color from frontmatter (`color:`), or null if not set. */
	color: string | null;
	/** The color actually shown: `color` if set, otherwise one picked so plotlines differ. */
	shownColor: string;
	/**
	 * Names of the plotlines this one continues from (`continues_from:`).
	 * Two or more = a merge; two plotlines continuing from the same one = a split.
	 */
	from: string[];
}

export interface Entity {
	path: string;
	name: string;
	type: EntityType;
	aliases: string[];
	/**
	 * `match_case: true`: the name and aliases only count in the text when written
	 * with the same capitals (so a character called Hope isn't found in "I hope").
	 */
	matchCase: boolean;
	/** The raw frontmatter, kept for later stages (faction, family, born, region, leader). */
	frontmatter: Record<string, unknown>;
}

/** One scene, by its chapter and its position in the chapter. */
export interface SceneRef {
	chapterPath: string;
	/** Scene.index */
	sceneIndex: number;
}

/** A character in a pair: a note, or a POV/cast name with no note. */
export interface PairMember {
	/** Same as Appearance.key. */
	key: string;
	name: string;
	path: string | null;
}

/** Two characters who share at least one scene (stage 2). */
export interface CharacterPair {
	/** a comes before b alphabetically. */
	a: PairMember;
	b: PairMember;
	/** Every scene where both appear in any way, in reading order. */
	scenes: SceneRef[];
	/** How many of those scenes have both of them there (POV or cast), not just named or linked. */
	present: number;
}

/** Everything the plugin knows about the story at one moment. */
export interface StorySnapshot {
	/** In reading order: by number, unnumbered chapters last. */
	chapters: Chapter[];
	plotlines: Plotline[];
	entities: Entity[];
	/** Chapter numbers used by more than one chapter. */
	duplicateNumbers: number[];
	/** Total words in all chapters (stage 3). */
	words: number;
	/** Pairs of characters who share scenes, most shared scenes first (stage 2). */
	pairs: CharacterPair[];
	/** Family ties as written in character notes (stage 2). Use familyOf() for one character's view, both sides. */
	family: FamilyTie[];
	/** Other named relationships (friend, rival...) from `relationships:` in character notes (stage 2). */
	relationships: FamilyTie[];
	/** Factions and their members, from `faction:` on characters and `leader:` on faction notes (stage 2). */
	factions: Faction[];
}
