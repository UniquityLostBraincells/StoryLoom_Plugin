/**
 * The story index: an in-memory picture of the story, rebuilt from the vault.
 *
 * It reads frontmatter from Obsidian's metadata cache and reads chapter text
 * (for scene breaks) with vault.cachedRead. It never writes anything.
 *
 * Views subscribe with `index.on("changed", ...)` and read `index.snapshot`.
 */

import { App, Events, TAbstractFile, TFile, debounce, normalizePath } from "obsidian";
import type { StoryLoomSettings } from "../settings";
import { assignPlotlineColors } from "./colors";
import { buildMatcher, findAppearances, proseLines } from "./appearances";
import { findPairs } from "./together";
import { blankRanges, countWords } from "./wordCount";
import { readerNumbers } from "./compile";
import { findFactions, findFamily, findRelationships } from "./relations";
import {
	basenameOf,
	buildScenes,
	findBodyStartLine,
	findSummaryRange,
	isSceneBreakLine,
	normalizeKey,
	splitLines,
	parseAliases,
	parseChapterFields,
	parseLinkList,
	parseText,
} from "./parser";
import {
	ENTITY_TYPES,
	type Chapter,
	type Entity,
	type EntityType,
	type LinkOrText,
	type Plotline,
	type StorySnapshot,
} from "./types";

const EMPTY: StorySnapshot = { chapters: [], plotlines: [], entities: [], duplicateNumbers: [], words: 0, pairs: [], family: [], relationships: [], factions: [] };

/** How long to wait after the last change before rebuilding. */
const REBUILD_DELAY_MS = 300;

export class StoryIndex extends Events {
	snapshot: StorySnapshot = EMPTY;

	/** Increases on every rebuild, so an older rebuild that finishes late is thrown away. */
	private generation = 0;

	/** Ask for a rebuild. Many calls close together cause only one rebuild. */
	readonly requestRebuild = debounce(() => void this.rebuild(), REBUILD_DELAY_MS, true);

	constructor(readonly app: App, private getSettings: () => StoryLoomSettings) {
		super();
	}

	/**
	 * Should an edit to this note trigger a rebuild? True for notes in the story
	 * folders, and for notes elsewhere that declare a `type:`.
	 * (Creating, deleting and renaming always rebuild; see main.ts.)
	 */
	isRelevant(file: TFile): boolean {
		if (file.extension !== "md") return false;
		const f = this.getSettings().folders;
		const watched = [f.chapters, f.characters, f.places, f.factions, f.lore, f.plotlines];
		if (watched.some((folder) => isInFolder(file.path, folder))) return true;
		return typeof this.fileCache(file)?.type === "string";
	}

	/** Does creating, deleting or renaming this file or folder need a rebuild? */
	isStructural(file: TAbstractFile): boolean {
		return !(file instanceof TFile) || file.extension === "md";
	}

	async rebuild(): Promise<void> {
		const gen = ++this.generation;
		const settings = this.getSettings();
		const folders = settings.folders;
		const files = this.app.vault.getMarkdownFiles();

		const plotlines: Plotline[] = [];
		const entities: Entity[] = [];
		const chapterFiles: TFile[] = [];

		for (const file of files) {
			const fm = this.fileCache(file) ?? {};
			const declared = typeof fm.type === "string" ? fm.type.trim().toLowerCase() : null;

			if (declared === "plotline" || (declared === null && isInFolder(file.path, folders.plotlines))) {
				plotlines.push(toPlotline(file, fm));
			} else if (declared && (ENTITY_TYPES as readonly string[]).includes(declared)) {
				entities.push(toEntity(file, fm, declared as EntityType));
			} else if (declared === null && entityTypeFromFolder(file.path, settings)) {
				entities.push(toEntity(file, fm, entityTypeFromFolder(file.path, settings)!));
			} else if (isInFolder(file.path, folders.chapters)) {
				chapterFiles.push(file);
			}
		}

		const plotlineByKey = new Map<string, string>();
		for (const p of plotlines) {
			plotlineByKey.set(p.key, p.key);
			for (const a of p.aliases) {
				const k = normalizeKey(a);
				if (!plotlineByKey.has(k)) plotlineByKey.set(k, p.key);
			}
		}
		const resolvePlotline = (v: LinkOrText | null): string | null =>
			v ? plotlineByKey.get(normalizeKey(v.name)) ?? null : null;

		const matcher = buildMatcher(entities);
		const chapters: Chapter[] = [];
		for (const file of chapterFiles) {
			let text = "";
			try {
				text = await this.app.vault.cachedRead(file);
			} catch (e) {
				console.warn(`Story Loom: couldn't read ${file.path}`, e);
			}
			// A newer rebuild started while we were reading: stop, it will finish the job.
			if (gen !== this.generation) return;

			const fields = parseChapterFields(this.fileCache(file), file.basename);
			// Each scene's text runs from its start line to the next scene's.
			const lines = splitLines(text);
			const prose = proseLines(lines, findBodyStartLine(lines));
			const built = buildScenes(file.path, fields, text);
			// Word counts also leave out each scene's summary callout.
			const countable = blankRanges(
				prose,
				built.flatMap((s) => findSummaryRange(lines, isSceneBreakLine(lines[s.line] ?? "") ? s.line + 1 : s.line) ?? [])
			);
			const scenes = built.map((s, i) => {
				const end = built[i + 1]?.line ?? lines.length;
				return {
					...s,
					plotlineKey: resolvePlotline(s.plotline),
					appearances: findAppearances(s, prose.slice(s.line, end).join("\n"), matcher),
					words: countWords(countable.slice(s.line, end).join("\n")),
				};
			});
			const words = scenes.reduce((sum, s) => sum + s.words, 0);
			chapters.push({ path: file.path, basename: file.basename, ...fields, scenes, duplicateNumber: false, words, readerNumber: null });
		}

		chapters.sort(compareChapters);
		readerNumbers(chapters).forEach((n, i) => (chapters[i].readerNumber = n));

		const counts = new Map<number, number>();
		for (const c of chapters) {
			if (c.number !== null) counts.set(c.number, (counts.get(c.number) ?? 0) + 1);
		}
		const duplicateNumbers = [...counts].filter(([, n]) => n > 1).map(([num]) => num);
		for (const c of chapters) {
			c.duplicateNumber = c.number !== null && (counts.get(c.number) ?? 0) > 1;
		}

		plotlines.sort((a, b) => a.name.localeCompare(b.name));
		const colors = assignPlotlineColors(plotlines);
		for (const p of plotlines) p.shownColor = colors.get(p.key)!;
		entities.sort((a, b) => a.name.localeCompare(b.name));

		this.snapshot = {
			chapters,
			plotlines,
			entities,
			duplicateNumbers,
			words: chapters.reduce((sum, c) => sum + c.words, 0),
			pairs: findPairs(chapters),
			family: findFamily(entities),
			relationships: findRelationships(entities),
			factions: findFactions(entities),
		};
		this.trigger("changed", this.snapshot);
	}

	/** The plotline note matching a name or alias (ignoring case), if any. */
	findPlotline(name: string): Plotline | null {
		const key = normalizeKey(name);
		if (key === "") return null;
		const plotlines = this.snapshot.plotlines;
		return (
			plotlines.find((p) => p.key === key) ??
			plotlines.find((p) => p.aliases.some((a) => normalizeKey(a) === key)) ??
			null
		);
	}

	/** The character/place/faction/lore note matching a name or alias, if any. */
	findEntity(name: string, type?: EntityType): Entity | null {
		const key = normalizeKey(name);
		if (key === "") return null;
		const pool = this.snapshot.entities.filter((e) => !type || e.type === type);
		return (
			pool.find((e) => normalizeKey(e.name) === key) ??
			pool.find((e) => e.aliases.some((a) => normalizeKey(a) === key)) ??
			null
		);
	}

	/** Is this file one of the story's chapters? */
	isChapter(file: TFile): boolean {
		return this.snapshot.chapters.some((c) => c.path === file.path) ||
			(file.extension === "md" && isInFolder(file.path, this.getSettings().folders.chapters));
	}

	private fileCache(file: TFile): Record<string, unknown> | null {
		return (this.app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown>) ?? null;
	}
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** True if `path` is inside `folder` (at any depth). */
export function isInFolder(path: string, folder: string): boolean {
	const f = normalizePath(folder);
	if (f === "" || f === "/") return false;
	return path.toLowerCase().startsWith(f.toLowerCase() + "/");
}

function entityTypeFromFolder(path: string, settings: StoryLoomSettings): EntityType | null {
	const f = settings.folders;
	if (isInFolder(path, f.characters)) return "character";
	if (isInFolder(path, f.places)) return "place";
	if (isInFolder(path, f.factions)) return "faction";
	if (isInFolder(path, f.lore)) return "lore";
	return null;
}

function toPlotline(file: TFile, fm: Record<string, unknown>): Plotline {
	const name = basenameOf(file.path);
	return {
		path: file.path,
		name,
		key: normalizeKey(name),
		aliases: parseAliases(fm.aliases),
		color: parseText(fm.color),
		shownColor: "",
		from: parseLinkList(fm.continues_from).map((l) => l.name),
	};
}

function toEntity(file: TFile, fm: Record<string, unknown>, type: EntityType): Entity {
	return {
		path: file.path,
		name: basenameOf(file.path),
		type,
		aliases: parseAliases(fm.aliases),
		matchCase: fm.match_case === true || (typeof fm.match_case === "string" && fm.match_case.trim().toLowerCase() === "true"),
		frontmatter: fm,
	};
}

/** Reading order: by number, then unnumbered chapters, ties broken by file name. */
export function compareChapters(a: Chapter, b: Chapter): number {
	if (a.number !== null && b.number !== null && a.number !== b.number) return a.number - b.number;
	if (a.number === null && b.number !== null) return 1;
	if (a.number !== null && b.number === null) return -1;
	return a.basename.localeCompare(b.basename, undefined, { numeric: true });
}
