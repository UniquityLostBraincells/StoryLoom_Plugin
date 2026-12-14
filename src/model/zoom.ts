/**
 * Plotline board zoom: the maths, kept pure so it can be unit tested.
 * 1 = normal size, 0.5 = half size.
 */

export const MIN_ZOOM = 0.15;
export const MAX_ZOOM = 1.5;
/** Below this, cards only show their status dot and title (in bigger text). */
export const COMPACT_BELOW = 0.6;
/** The levels the − and + buttons step through. */
export const ZOOM_STEPS = [0.15, 0.2, 0.3, 0.4, 0.5, 0.65, 0.8, 1, 1.25, 1.5];

export function clampZoom(z: number): number {
	if (!Number.isFinite(z)) return 1;
	return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(z * 1000) / 1000));
}

/** The next level in or out from `z` (dir 1 = in, -1 = out). */
export function stepZoom(z: number, dir: 1 | -1): number {
	const eps = 0.001;
	if (dir > 0) return ZOOM_STEPS.find((s) => s > z + eps) ?? MAX_ZOOM;
	return [...ZOOM_STEPS].reverse().find((s) => s < z - eps) ?? MIN_ZOOM;
}

/** The zoom that shows the whole map in the space given, never above 100%. */
export function fitZoom(mapW: number, mapH: number, viewW: number, viewH: number): number {
	if (mapW <= 0 || mapH <= 0 || viewW <= 0 || viewH <= 0) return 1;
	return clampZoom(Math.min(1, viewW / mapW, viewH / mapH));
}

/**
 * The scroll position that keeps the same map point under the pointer
 * when zooming from `from` to `to`. `offset` is the pointer's distance from
 * the scroller's edge, `before` is unzoomed space in front of the map
 * (the sticky header, for vertical scrolling).
 */
export function anchoredScroll(scroll: number, offset: number, from: number, to: number, before = 0): number {
	const mapPoint = (scroll + offset - before) / from;
	return Math.max(0, mapPoint * to + before - offset);
}

/** "65%" */
export function zoomLabel(z: number): string {
	return `${Math.round(z * 100)}%`;
}

// ---------------------------------------------------------------------------
// Layout sizes for a zoom level
// ---------------------------------------------------------------------------

/** The board's sizes at 100% (same numbers as plotlineMap's defaults). */
const BASE = { cardW: 210, cardH: 116, gapX: 120, labelH: 28, trackGap: 56, padX: 32, padY: 20 };

/** Zoomed far out, a card is one line tall: status dot and title. */
export const COMPACT = { cardH: 30, labelH: 24, trackGap: 14, minGapX: 16, maxCardW: 420 };

export function isCompact(z: number): boolean {
	return z < COMPACT_BELOW;
}

export interface ZoomMetrics {
	cardW: number;
	cardH: number;
	gapX: number;
	labelH: number;
	trackGap: number;
	padX: number;
	padY: number;
}

/**
 * Layout sizes for a zoom level. Down to COMPACT_BELOW everything shrinks
 * evenly (the view scales cards and names to match). Below it, positions keep
 * shrinking but cards are one line tall at normal text size; the view widens
 * each chapter's cards to fit their titles (cardWidthFor).
 */
export function metricsForZoom(z: number): ZoomMetrics {
	const pad = { padX: BASE.padX, padY: BASE.padY };
	if (!isCompact(z)) {
		return { cardW: BASE.cardW * z, cardH: BASE.cardH * z, gapX: BASE.gapX * z, labelH: BASE.labelH * z, trackGap: BASE.trackGap * z, ...pad };
	}
	return {
		cardW: BASE.cardW * z,
		cardH: COMPACT.cardH,
		gapX: Math.max(COMPACT.minGapX, BASE.gapX * z),
		labelH: COMPACT.labelH,
		trackGap: COMPACT.trackGap,
		...pad,
	};
}

/**
 * The biggest zoom (never above 100%) at which the map fits the space given.
 * `sizeAt` lays the map out at a zoom; it may grow unevenly (compact cards
 * widen to fit their titles), so this searches instead of dividing.
 */
export function fitZoomBy(sizeAt: (z: number) => { width: number; height: number }, viewW: number, viewH: number): number {
	const fits = (z: number) => {
		const s = sizeAt(z);
		return s.width <= viewW && s.height <= viewH;
	};
	if (viewW <= 0 || viewH <= 0) return 1;
	if (fits(1)) return 1;
	if (!fits(MIN_ZOOM)) return MIN_ZOOM;
	let lo = MIN_ZOOM;
	let hi = 1;
	for (let i = 0; i < 14; i++) {
		const mid = (lo + hi) / 2;
		if (fits(mid)) lo = mid;
		else hi = mid;
	}
	return clampZoom(Math.floor(lo * 1000) / 1000);
}
