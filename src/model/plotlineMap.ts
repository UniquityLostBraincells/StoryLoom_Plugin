/**
 * Lays out the plotline map: every plotline is a horizontal line that starts at
 * its first scene and ends at its last, with the scene cards sitting on it.
 * Chapters run left to right. Every plotline has its own row ("track"),
 * ordered by where it starts.
 * Plotlines that continue from others (merges and splits) are joined by curves.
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

export interface MapColumn {
	chapter: Chapter;
	x: number;
	width: number;
}

export interface PlotlineMap {
	columns: MapColumn[];
	lines: MapLine[];
	connections: MapConnection[];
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

export function buildPlotlineMap(snap: StorySnapshot, m: MapMetrics = DEFAULT_METRICS): PlotlineMap {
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

	// --- Columns: room for the most scenes any one line has in that chapter. ---
	const columns: MapColumn[] = [];
	const slotOf = new Map<string, { cardW: number; slotW: number; inset: number }>();
	let x = m.padX;
	for (const chapter of snap.chapters) {
		let most = 1;
		for (const p of pending.values()) most = Math.max(most, p.byChapter.get(chapter.path)?.length ?? 0);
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
			scenes.forEach((scene, i) => {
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

	// --- Tracks: one row per line, earliest-starting at the top. "No plotline" goes last. ---
	const order = [...lines].sort(
		(a, b) => Number(a.kind === "none") - Number(b.kind === "none") || a.startX - b.startX || a.name.localeCompare(b.name)
	);
	order.forEach((line, i) => (line.track = i));

	const trackH = m.labelH + m.cardH + m.trackGap;
	for (const line of lines) {
		line.top = m.padY + line.track * trackH;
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

	const used = new Set(lines.map((l) => l.key));
	const unused = snap.plotlines.filter((p) => !used.has(p.key));
	const tracks = lines.length;
	return { columns, lines, connections, unused, width, height: m.padY * 2 + Math.max(1, tracks) * trackH };
}
