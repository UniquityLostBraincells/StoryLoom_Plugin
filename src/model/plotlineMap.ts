/**
 * Lays out the plotline map: every plotline is a horizontal line that starts at
 * its first scene and ends at its last, with the scene cards sitting on it.
 * Chapters run left to right. Every plotline has its own row ("track").
 * The main plotline runs through the middle; plotlines that branch off it sit
 * next to it, above and below, and their own branches further out.
 * Plotlines that continue from others (merges and splits) are joined by curves.
 * Inside a chapter, scenes step left to right in reading order, whatever
 * their plotline; where a chapter switches plotline between two scenes, a
 * "branch" curve joins those two cards.
 *
 * Pure, no Obsidian imports, so it can be unit tested. All sizes are in pixels
 * on screen. The sizes come from MapMetrics, so the board can zoom by laying
 * the map out again with smaller (or, zoomed far out, compact) sizes.
 */

import { normalizeKey } from "./parser";
import type { Chapter, Plotline, Scene, StorySnapshot } from "./types";

export const CARD_W = 210;
export const CARD_H = 116;
/** Horizontal room per card: the card plus a long stretch of visible line. */
export const SLOT_W = CARD_W + 120;
/** Room above a card for the plotline's name. */
export const LABEL_H = 28;
export const TRACK_H = LABEL_H + CARD_H + 56;
export const PAD_X = 32;
export const PAD_Y = 20;

/** The sizes a layout uses. DEFAULT_METRICS is the board at 100%. */
export interface MapMetrics {
	cardW: number;
	cardH: number;
	/** Visible line between two cards. */
	gapX: number;
	/** Room above a card for the plotline's name. */
	labelH: number;
	/** Space below a track's cards, before the next track's name. */
	trackGap: number;
	padX: number;
	padY: number;
	/** Wider cards for some chapters (by path), e.g. so titles fit on one line. Never narrower than cardW. */
	cardWidthFor?: Map<string, number>;
	/** The least width each chapter's column may have (by path), e.g. so its header name fits. */
	columnMin?: Map<string, number>;
}

export const DEFAULT_METRICS: MapMetrics = {
	cardW: CARD_W,
	cardH: CARD_H,
	gapX: SLOT_W - CARD_W,
	labelH: LABEL_H,
	trackGap: TRACK_H - LABEL_H - CARD_H,
	padX: PAD_X,
	padY: PAD_Y,
};

export type LineKind = "plotline" | "unknown" | "none";

export interface MapCard {
	scene: Scene;
	chapter: Chapter;
	title: string;
	/** Top-left corner of the card. */
	x: number;
	y: number;
	/** Card size (cards in one chapter's column share a width). */
	w: number;
	h: number;
}

export interface MapLine {
	key: string;
	name: string;
	color: string | null;
	/** plotline = has a note; unknown = named in a chapter but has no note; none = no plotline set. */
	kind: LineKind;
	plotline: Plotline | null;
	track: number;
	/** Vertical centre of the line (through the middle of its cards). */
	y: number;
	/** Top of the track, where the name sits. */
	top: number;
	startX: number;
	endX: number;
	cards: MapCard[];
	/** Keys of the lines this one continues from. */
	parents: string[];
	/** The main plotline: drawn in the middle, thicker. */
	isMain: boolean;
}

export interface MapConnection {
	from: string;
	to: string;
	x1: number;
	y1: number;
	x2: number;
	y2: number;
	color: string | null;
}

/**
 * A chapter switching plotline between two scenes in a row: drawn as a curve
 * that leaves the first card through its top or bottom edge (whichever faces
 * the other plotline) and enters the next card through the facing edge.
 * (x1, y1) and (x2, y2) are the middles of those edges.
 */
export interface MapBranch {
	chapterPath: string;
	/** Scene.index of the scene before and after the switch. */
	fromScene: number;
	toScene: number;
	x1: number;
	y1: number;
	x2: number;
	y2: number;
	/** Colour of the plotline it switches to (null = no colour, e.g. No plotline). */
	color: string | null;
}

export interface MapColumn {
	chapter: Chapter;
	x: number;
	width: number;
}

export interface PlotlineMap {
	columns: MapColumn[];
	lines: MapLine[];
	connections: MapConnection[];
	/** Plotline switches inside chapters. */
	branches: MapBranch[];
	/** Plotline notes no scene uses yet (not drawn). */
	unused: Plotline[];
	width: number;
	height: number;
}

export const NONE_KEY = "\u0000none";
const unknownKey = (name: string) => `\u0000?${normalizeKey(name)}`;

export function cardTitle(scene: Scene, chapter: Chapter): string {
	if (scene.title) return scene.title;
	const i = chapter.scenes.indexOf(scene);
	return i <= 0 ? chapter.title : `${chapter.title} · scene ${i + 1}`;
}

/** Which line a scene belongs on. */
function lineKeyOf(scene: Scene): { key: string; kind: LineKind; name: string } {
	if (scene.plotlineKey) return { key: scene.plotlineKey, kind: "plotline", name: scene.plotline?.name ?? "" };
	if (scene.plotline) return { key: unknownKey(scene.plotline.name), kind: "unknown", name: scene.plotline.name };
	return { key: NONE_KEY, kind: "none", name: "No plotline" };
}

/** Layout choices that aren't sizes. */
export interface MapOptions {
	/** Path of the plotline note chosen as the main plotline. If it isn't drawn, the one with the most scenes is used. */
	mainPath?: string | null;
	/** Extra space above the first row, e.g. to bring the main line to the middle of the screen. */
	offsetY?: number;
}

/**
 * How far to move the map down so its main line sits in the middle of a view
 * `viewH` tall, without pushing the bottom row out of view. 0 if the map is
 * as tall as the view or taller (then scrolling brings the main line to the middle).
 */
export function centreOffset(mainY: number, mapH: number, viewH: number): number {
	if (mapH >= viewH) return 0;
	return Math.min(viewH - mapH, Math.max(0, viewH / 2 - mainY));
}

const byStart = (a: MapLine, b: MapLine) => a.startX - b.startX || a.name.localeCompare(b.name);

/**
 * The main line: the chosen plotline if it has scenes, else the plotline (or
 * unknown plotline) with the most scenes, earliest first on a tie.
 */
export function pickMain(lines: MapLine[], mainPath: string | null): MapLine | null {
	const candidates = lines.filter((l) => l.kind !== "none");
	const chosen = mainPath ? candidates.find((l) => l.plotline?.path === mainPath) : undefined;
	if (chosen) return chosen;
	return [...candidates].sort((a, b) => b.cards.length - a.cards.length || byStart(a, b))[0] ?? null;
}

/**
 * Rows from top to bottom. The main line is in the middle. Each plotline joined
 * to it (it branches off the main one, or the main one grows out of it) starts
 * a group: that plotline, then the ones joined to it, further out. Groups go
 * above or below, whichever side has fewer rows (above first), earliest first.
 * Plotlines not joined to the main one come after, in groups the same way.
 */
function trackOrder(lines: MapLine[], drawn: Map<string, MapLine>, mainPath: string | null): MapLine[] {
	const none = lines.filter((l) => l.kind === "none");
	const main = pickMain(lines, mainPath);
	if (!main) return none;
	main.isMain = true;

	const joined = new Map<string, MapLine[]>();
	for (const l of lines) joined.set(l.key, []);
	for (const l of lines) {
		for (const p of l.parents) {
			const parent = drawn.get(p);
			if (!parent) continue;
			joined.get(l.key)!.push(parent);
			joined.get(p)!.push(l);
		}
	}

	const placed = new Set<string>([main.key]);
	const walk = (line: MapLine): MapLine[] => {
		placed.add(line.key);
		const out = [line];
		for (const next of [...joined.get(line.key)!].sort(byStart)) {
			if (!placed.has(next.key)) out.push(...walk(next));
		}
		return out;
	};

	const groups: MapLine[][] = [];
	for (const next of [...joined.get(main.key)!].sort(byStart)) {
		if (!placed.has(next.key)) groups.push(walk(next));
	}
	for (const l of [...lines].sort(byStart)) {
		if (l.kind !== "none" && !placed.has(l.key)) groups.push(walk(l));
	}

	const above: MapLine[] = [];
	const below: MapLine[] = [];
	for (const g of groups) (above.length <= below.length ? above : below).push(...g);
	return [...above.reverse(), main, ...below, ...none];
}

export function buildPlotlineMap(snap: StorySnapshot, m: MapMetrics = DEFAULT_METRICS, opts: MapOptions = {}): PlotlineMap {
	const plotlineByKey = new Map(snap.plotlines.map((p) => [p.key, p]));

	// --- Group scenes by line and chapter, in reading order. ---
	type Pending = { key: string; kind: LineKind; name: string; byChapter: Map<string, Scene[]> };
	const pending = new Map<string, Pending>();
	for (const chapter of snap.chapters) {
		for (const scene of chapter.scenes) {
			const { key, kind, name } = lineKeyOf(scene);
			let p = pending.get(key);
			if (!p) pending.set(key, (p = { key, kind, name, byChapter: new Map() }));
			let list = p.byChapter.get(chapter.path);
			if (!list) p.byChapter.set(chapter.path, (list = []));
			list.push(scene);
		}
	}

	// --- Columns: one place per scene, so scenes read left to right in order. ---
	const columns: MapColumn[] = [];
	const slotOf = new Map<string, { cardW: number; slotW: number; inset: number }>();
	let x = m.padX;
	for (const chapter of snap.chapters) {
		const most = Math.max(1, chapter.scenes.length);
		const cardW = Math.max(m.cardW, m.cardWidthFor?.get(chapter.path) ?? 0);
		const slotW = cardW + m.gapX;
		const width = Math.max(most * slotW, m.columnMin?.get(chapter.path) ?? 0);
		// A column made wider for its header keeps its cards in the middle.
		slotOf.set(chapter.path, { cardW, slotW, inset: (width - most * slotW) / 2 + m.gapX / 2 });
		columns.push({ chapter, x, width });
		x += width;
	}
	const width = x + m.padX;
	const columnOf = new Map(columns.map((c) => [c.chapter.path, c]));

	// --- Lines with their cards' x positions (y comes after tracks are assigned). ---
	const lines: MapLine[] = [];
	for (const p of pending.values()) {
		const plotline = p.kind === "plotline" ? plotlineByKey.get(p.key) ?? null : null;
		const cards: MapCard[] = [];
		for (const chapter of snap.chapters) {
			const scenes = p.byChapter.get(chapter.path);
			if (!scenes) continue;
			const col = columnOf.get(chapter.path)!;
			const slot = slotOf.get(chapter.path)!;
			scenes.forEach((scene) => {
				// The scene's place in its chapter, not in this line.
				const i = Math.max(0, chapter.scenes.indexOf(scene));
				cards.push({
					scene,
					chapter,
					title: cardTitle(scene, chapter),
					x: col.x + slot.inset + i * slot.slotW,
					y: 0,
					w: slot.cardW,
					h: m.cardH,
				});
			});
		}
		lines.push({
			key: p.key,
			name: plotline?.name ?? p.name,
			color: plotline?.shownColor ?? null,
			kind: p.kind,
			plotline,
			track: 0,
			y: 0,
			top: 0,
			startX: cards[0].x,
			endX: cards[cards.length - 1].x + cards[cards.length - 1].w,
			cards,
			parents: [],
			isMain: false,
		});
	}

	// --- Parents: resolve continues_from names (and aliases) to drawn lines. ---
	const drawn = new Map(lines.map((l) => [l.key, l]));
	const keyByName = new Map<string, string>();
	for (const p of snap.plotlines) {
		keyByName.set(p.key, p.key);
		for (const a of p.aliases) if (!keyByName.has(normalizeKey(a))) keyByName.set(normalizeKey(a), p.key);
	}
	for (const line of lines) {
		if (!line.plotline) continue;
		const parents = line.plotline.from
			.map((n) => keyByName.get(normalizeKey(n)))
			.filter((k): k is string => !!k && k !== line.key && drawn.has(k));
		line.parents = [...new Set(parents)];
	}

	// --- Tracks: main plotline in the middle, branches around it. "No plotline" goes last. ---
	const order = trackOrder(lines, drawn, opts.mainPath ?? null);
	order.forEach((line, i) => (line.track = i));

	const trackH = m.labelH + m.cardH + m.trackGap;
	const offsetY = Math.max(0, opts.offsetY ?? 0);
	for (const line of lines) {
		line.top = offsetY + m.padY + line.track * trackH;
		const cardTop = line.top + m.labelH;
		line.y = cardTop + m.cardH / 2;
		for (const c of line.cards) c.y = cardTop;
	}

	// --- Connections: from the end of each parent to the start of the child. ---
	const connections: MapConnection[] = [];
	for (const line of lines) {
		for (const parentKey of line.parents) {
			const parent = drawn.get(parentKey)!;
			connections.push({
				from: parent.key,
				to: line.key,
				x1: parent.endX,
				y1: parent.y,
				x2: line.startX,
				y2: line.y,
				color: parent.color,
			});
		}
	}

	// --- Branches: a chapter switching plotline between two scenes in a row. ---
	const placed = new Map<Scene, { card: MapCard; line: MapLine }>();
	for (const line of lines) for (const card of line.cards) placed.set(card.scene, { card, line });
	const branches: MapBranch[] = [];
	for (const chapter of snap.chapters) {
		for (let i = 1; i < chapter.scenes.length; i++) {
			const a = placed.get(chapter.scenes[i - 1]);
			const b = placed.get(chapter.scenes[i]);
			if (!a || !b || a.line === b.line) continue;
			const down = b.line.y > a.line.y;
			branches.push({
				chapterPath: chapter.path,
				fromScene: a.card.scene.index,
				toScene: b.card.scene.index,
				x1: a.card.x + a.card.w / 2,
				y1: down ? a.card.y + a.card.h : a.card.y,
				x2: b.card.x + b.card.w / 2,
				y2: down ? b.card.y : b.card.y + b.card.h,
				color: b.line.color,
			});
		}
	}

	const used = new Set(lines.map((l) => l.key));
	const unused = snap.plotlines.filter((p) => !used.has(p.key));
	const tracks = lines.length;
	return { columns, lines, connections, branches, unused, width, height: offsetY + m.padY * 2 + Math.max(1, tracks) * trackH };
}
