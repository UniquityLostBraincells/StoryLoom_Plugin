/**
 * The plotline board, drawn as a map: each plotline is a line from its first
 * scene to its last, with the scene cards sitting on it. Chapters run left to
 * right. Lines that continue from others (merges and splits) are joined by curves.
 *
 * Dragging a chapter's header reorders chapters: the plugin renumbers them and
 * renames their files (see ops/renumber.ts). Apart from that it only edits
 * plotline notes: creating one, or setting/removing `continues_from`.
 * It never changes the text of a chapter.
 */

import { ItemView, Keymap, MarkdownView, Menu, Notice, TFile, WorkspaceLeaf, debounce, setIcon } from "obsidian";
import type StoryLoomPlugin from "../main";
import { NewChapterModal } from "../modals/newChapter";
import { MergePlotlinesModal, SplitPlotlineModal } from "../modals/plotlineLinks";
import { CARD_H, CARD_W, centreOffset, type MapCard, type MapLine, type MapMetrics, type PlotlineMap, buildPlotlineMap, cardTitle } from "../model/plotlineMap";
import type { Chapter } from "../model/types";
import { formatWordCount } from "../model/wordCount";
import { COMPACT, clampZoom, fitZoomBy, isCompact, metricsForZoom, stepZoom, zoomLabel } from "../model/zoom";
import { createPlotlineNote } from "../ops/chapters";
import { unlinkPlotlines } from "../ops/plotlines";
import { moveItem } from "../ops/renumberPlan";

export const BOARD_VIEW_TYPE = "story-loom-board";

const STATUS_LABEL = { idea: "Idea", draft: "Draft", done: "Done" } as const;
const SVG_NS = "http://www.w3.org/2000/svg";
/** How far a line reaches past its first and last card. */
const LINE_OVERHANG = 14;
/** Height of the sticky chapter header, which doesn't zoom. */
const HEADER_H = 34;
/** Card padding, borders (4px left, 1px right), status dot and gap around a compact card's title, plus a little room. */
const COMPACT_CARD_CHROME = 12 * 2 + 5 + 8 + 8 + 6;
/** Header column padding (both sides) plus a little room. */
const HEADER_CHROME = 12 * 2 + 6;
/** Space between the parts of a header (number, title, badge, word count). */
const HEADER_GAP = 8;

/** What a chapter header shows before the title: its number, or "Interlude". */
function headerTag(c: Chapter): string {
	if (c.interlude) return "Interlude";
	return c.number === null ? "–" : String(c.number);
}

/** Measures text in the board's own fonts. */
type Measure = (text: string) => number;

export class BoardView extends ItemView {
	private scroller: HTMLElement | null = null;
	/** The current layout. Null when the board is empty. */
	private map: PlotlineMap | null = null;
	private zoom = 1;
	/** A redraw for a zoom change, waiting for the next frame (wheel events come fast). */
	private zoomFrame: number | null = null;
	/** Where to keep still while zooming: the map point under the pointer, as fractions. */
	private zoomAnchor: { fx: number; fy: number; offX: number; offY: number } | null = null;

	/** Remember the zoom for this vault, once it stops changing. */
	private readonly saveZoom = debounce(() => {
		this.plugin.settings.boardZoom = this.zoom;
		void this.plugin.saveData(this.plugin.settings);
	}, 800, true);

	constructor(
		leaf: WorkspaceLeaf,
		private plugin: StoryLoomPlugin
	) {
		super(leaf);
	}

	getViewType(): string {
		return BOARD_VIEW_TYPE;
	}

	getDisplayText(): string {
		return "Plotline board";
	}

	getIcon(): string {
		return "git-merge";
	}

	async onOpen(): Promise<void> {
		this.contentEl.addClass("story-loom-board-view");
		this.zoom = clampZoom(this.plugin.settings.boardZoom ?? 1);
		this.registerEvent(this.plugin.index.on("changed", () => this.render()));
		// Ctrl/Cmd + mouse wheel (or a trackpad pinch) zooms around the pointer.
		this.registerDomEvent(
			this.contentEl,
			"wheel",
			(evt) => {
				if (!(evt.ctrlKey || evt.metaKey) || !this.scroller?.contains(evt.target as Node)) return;
				evt.preventDefault();
				this.setZoom(this.zoom * Math.exp(-evt.deltaY * 0.0015), evt);
			},
			{ passive: false }
		);
		this.render();
	}

	async onClose(): Promise<void> {
		this.redrawAfterResize.cancel();
		if (this.zoomFrame !== null) cancelAnimationFrame(this.zoomFrame);
		this.saveZoom.run();
		this.contentEl.empty();
	}

	// -----------------------------------------------------------------------
	// Drawing
	// -----------------------------------------------------------------------

	private render(): void {
		const scrollLeft = this.scroller?.scrollLeft ?? 0;
		const scrollTop = this.scroller?.scrollTop ?? 0;

		const el = this.contentEl;
		el.empty();
		const snap = this.plugin.index.snapshot;

		// --- Top bar ---
		const bar = el.createDiv({ cls: "story-loom-board-bar" });
		bar.createDiv({ cls: "story-loom-board-heading", text: "Plotline board" });
		const count = bar.createDiv({ cls: "story-loom-board-count" });
		if (snap.chapters.length) {
			const scenes = snap.chapters.reduce((n, c) => n + c.scenes.length, 0);
			count.setText(
				`${snap.chapters.length} ${snap.chapters.length === 1 ? "chapter" : "chapters"} · ${scenes} ${scenes === 1 ? "scene" : "scenes"} · ${snap.plotlines.length} ${snap.plotlines.length === 1 ? "plotline" : "plotlines"}`
			);
		}
		if (snap.chapters.length) {
			this.renderMainPicker(bar);
			this.renderZoomControls(bar);
		}
		this.toolbarButton(bar, "git-merge", "Merge", "Make one plotline continue from others", () =>
			new MergePlotlinesModal(this.app, this.plugin).open()
		);
		this.toolbarButton(bar, "git-fork", "Split", "Branch one plotline into several", () =>
			new SplitPlotlineModal(this.app, this.plugin).open()
		);
		const newBtn = bar.createEl("button", { text: "New chapter", cls: "mod-cta" });
		newBtn.addEventListener("click", () => this.newChapter());

		if (snap.chapters.length === 0) {
			this.scroller = this.map = null;
			const empty = el.createDiv({ cls: "story-loom-board-empty" });
			setIcon(empty.createDiv({ cls: "story-loom-board-empty-icon" }), "git-merge");
			empty.createEl("h3", { text: "Start your first chapter" });
			empty.createEl("p", {
				text: "Each plotline becomes a line across your book, with a card for every scene on it. Lines appear as you write.",
			});
			const b = empty.createEl("button", { text: "New chapter", cls: "mod-cta" });
			b.addEventListener("click", () => this.newChapter());
			return;
		}

		let map = buildPlotlineMap(snap, this.metricsFor(this.zoom), this.mapOptions());
		const compact = isCompact(this.zoom);

		if (map.unused.length) {
			const row = el.createDiv({ cls: "story-loom-board-unused" });
			row.createSpan({ text: "No scenes yet:" });
			for (const p of map.unused) {
				const chip = row.createSpan({ cls: "story-loom-board-unused-chip", text: p.name });
				chip.style.setProperty("--sl-line-color", p.shownColor);
				this.makeClickable(chip, (evt) => this.openPath(p.path, evt));
				chip.addEventListener("contextmenu", (evt) => this.plotlineMenu(evt, p.name, [], []));
			}
		}

		// --- Scrolling canvas: sticky chapter header, then the map ---
		this.scroller = el.createDiv({ cls: "story-loom-board-scroll" });
		this.makePannable(this.scroller);

		// Bring the main line to the middle of the screen when the board is shorter than it.
		const viewH = Math.max(0, this.scroller.clientHeight - HEADER_H);
		const mainLine = () => map.lines.find((l) => l.isMain) ?? null;
		const main0 = mainLine();
		if (main0 && viewH > 0) {
			const offsetY = centreOffset(main0.y, map.height, viewH);
			if (offsetY > 0) map = buildPlotlineMap(snap, this.metricsFor(this.zoom), { ...this.mapOptions(), offsetY });
		}
		// The canvas fills the screen, so the shaded chapter columns reach the bottom.
		const canvasH = Math.max(map.height, viewH);

		const header = this.scroller.createDiv({ cls: "story-loom-map-header" });
		header.toggleClass("is-compact", compact);
		header.style.width = `${map.width}px`;
		map.columns.forEach((col, i) => this.renderColumnHeader(header, col.chapter, col.x, col.width, i));

		const canvas = this.scroller.createDiv({ cls: "story-loom-map" });
		canvas.toggleClass("is-compact", compact);
		canvas.style.width = `${map.width}px`;
		canvas.style.height = `${canvasH}px`;

		const svg = document.createElementNS(SVG_NS, "svg");
		svg.setAttribute("class", "story-loom-map-svg");
		svg.setAttribute("width", String(map.width));
		svg.setAttribute("height", String(canvasH));
		canvas.appendChild(svg);

		// Shade every other chapter, so a chapter's cards read as a group. Interludes get their own tint.
		map.columns.forEach((col, i) => {
			const interlude = col.chapter.interlude;
			if (i % 2 === 0 && !interlude) return;
			const r = document.createElementNS(SVG_NS, "rect");
			r.setAttribute("x", String(col.x));
			r.setAttribute("y", "0");
			r.setAttribute("width", String(col.width));
			r.setAttribute("height", String(canvasH));
			r.setAttribute("class", interlude ? "story-loom-map-band is-interlude" : "story-loom-map-band");
			svg.appendChild(r);
		});

		// Merge/split curves first, so lines and cards sit on top.
		const overhang = this.overhang();
		for (const c of map.connections) {
			const x1 = c.x1 + overhang;
			const x2 = c.x2 - overhang;
			const bend = Math.max(40 * Math.min(1, this.zoom), Math.abs(x2 - x1) / 2);
			const path = document.createElementNS(SVG_NS, "path");
			path.setAttribute("d", `M ${x1} ${c.y1} C ${x1 + bend} ${c.y1}, ${x2 - bend} ${c.y2}, ${x2} ${c.y2}`);
			path.setAttribute("class", "story-loom-map-link");
			if (c.color) path.style.stroke = c.color;
			svg.appendChild(path);
		}

		// A chapter switching plotline between two scenes: a curve leaving one card's
		// top or bottom edge and entering the next card's facing edge.
		for (const b of map.branches) {
			const midY = (b.y1 + b.y2) / 2;
			const path = document.createElementNS(SVG_NS, "path");
			path.setAttribute("d", `M ${b.x1} ${b.y1} C ${b.x1} ${midY}, ${b.x2} ${midY}, ${b.x2} ${b.y2}`);
			path.setAttribute("class", "story-loom-map-branch");
			if (b.color) path.style.stroke = b.color;
			svg.appendChild(path);
		}

		for (const line of map.lines) this.renderLine(svg, canvas, line, map.lines);

		this.map = map;
		this.scroller.scrollLeft = scrollLeft;
		this.scroller.scrollTop = scrollTop;
		// On opening, or after choosing a main plotline: scroll a tall board to its main line.
		const main = mainLine();
		if (this.centreNext && main && map.height > viewH) {
			this.scroller.scrollTop = Math.max(0, main.y - viewH / 2);
		}
		this.centreNext = false;
	}

	/** Scroll to the main line on the next draw. */
	private centreNext = true;

	/** The pane changed size: lay out again, so the main line stays in the middle. */
	private readonly redrawAfterResize = debounce(() => this.render(), 150, true);

	onResize(): void {
		this.redrawAfterResize();
	}

	// -----------------------------------------------------------------------
	// Main plotline
	// -----------------------------------------------------------------------

	private mapOptions() {
		return { mainPath: this.plugin.settings.mainPlotline || null };
	}

	/** "Main plotline" dropdown: the line drawn in the middle, with branches around it. */
	private renderMainPicker(bar: HTMLElement): void {
		const plotlines = this.plugin.index.snapshot.plotlines;
		if (plotlines.length === 0) return;
		const wrap = bar.createDiv({ cls: "story-loom-main-picker" });
		wrap.createSpan({ cls: "story-loom-main-picker-label", text: "Main plotline" });
		const select = wrap.createEl("select", {
			cls: "dropdown",
			attr: { "aria-label": "The plotline drawn in the middle of the board, with the others branching around it" },
		});
		select.createEl("option", { value: "", text: "Automatic (most scenes)" });
		for (const p of plotlines) select.createEl("option", { value: p.path, text: p.name });
		const current = this.plugin.settings.mainPlotline;
		select.value = plotlines.some((p) => p.path === current) ? current : "";
		select.addEventListener("change", () => void this.setMainPlotline(select.value));
	}

	private async setMainPlotline(path: string): Promise<void> {
		this.plugin.settings.mainPlotline = path;
		await this.plugin.saveData(this.plugin.settings);
		this.centreNext = true;
		this.render();
	}

	// -----------------------------------------------------------------------
	// Zoom
	// -----------------------------------------------------------------------

	/**
	 * Layout sizes for a zoom level. Every column is at least as wide as its
	 * header needs, so chapter names are never cut off. Zoomed far out, each
	 * chapter's cards are as wide as its longest scene title.
	 */
	private metricsFor(z: number): MapMetrics {
		const chapters = this.plugin.index.snapshot.chapters;
		const compact = isCompact(z);
		const num = this.measure("story-loom-map-header", "story-loom-map-col", "story-loom-board-col-num");
		const title = this.measure("story-loom-map-header", "story-loom-map-col", "story-loom-board-col-title");
		const words = this.measure("story-loom-map-header", "story-loom-map-col", "story-loom-board-col-words");
		const columnMin = new Map<string, number>();
		for (const c of chapters) {
			let w = HEADER_CHROME + num(headerTag(c)) + HEADER_GAP + title(c.title);
			if (c.duplicateNumber) w += HEADER_GAP + 14;
			if (!compact) w += HEADER_GAP + words(formatWordCount(c.words));
			columnMin.set(c.path, Math.ceil(w));
		}
		const m: MapMetrics = { ...metricsForZoom(z), columnMin };
		if (compact) {
			const cardTitleW = this.measure("story-loom-map is-compact", "story-loom-card", "story-loom-card-title");
			m.cardWidthFor = new Map(
				chapters.map((c) => [
					c.path,
					Math.min(COMPACT.maxCardW, Math.ceil(COMPACT_CARD_CHROME + Math.max(...c.scenes.map((s) => cardTitleW(cardTitle(s, c)))))),
				])
			);
		}
		return m;
	}

	private measureCache = new Map<string, Measure>();

	/**
	 * A text measurer using the font of an element nested in these classes
	 * (outermost first), as it is styled on the board right now.
	 */
	private measure(...classes: string[]): Measure {
		const key = classes.join(">");
		const cached = this.measureCache.get(key);
		if (cached) return cached;
		const probe = this.contentEl.createDiv({ cls: "story-loom-measure" });
		let el: HTMLElement = probe;
		classes.forEach((cls, i) => (el = i === classes.length - 1 ? el.createSpan({ cls, text: "M" }) : el.createDiv({ cls })));
		const font = getComputedStyle(el).font;
		probe.remove();
		const ctx = document.createElement("canvas").getContext("2d");
		if (!ctx) return (t) => t.length * 7;
		ctx.font = font;
		const fn: Measure = (t) => ctx.measureText(t).width;
		this.measureCache.set(key, fn);
		return fn;
	}

	/** How far a line reaches past its first and last card. */
	private overhang(): number {
		return isCompact(this.zoom) ? 6 : LINE_OVERHANG * this.zoom;
	}

	private zoomLabelEl: HTMLElement | null = null;

	private renderZoomControls(bar: HTMLElement): void {
		const group = bar.createDiv({ cls: "story-loom-zoom" });
		const button = (icon: string | null, text: string | null, tip: string, onClick: () => void) => {
			const b = group.createEl("button", { cls: "story-loom-board-tool", attr: { "aria-label": tip } });
			if (icon) setIcon(b.createSpan(), icon);
			if (text) b.createSpan({ text });
			b.addEventListener("click", onClick);
			return b;
		};
		button("zoom-out", null, "Zoom out (Ctrl + scroll)", () => this.setZoom(stepZoom(this.zoom, -1)));
		this.zoomLabelEl = button(null, zoomLabel(this.zoom), "Back to 100%", () => this.setZoom(1));
		this.zoomLabelEl.addClass("story-loom-zoom-level");
		button("zoom-in", null, "Zoom in (Ctrl + scroll)", () => this.setZoom(stepZoom(this.zoom, 1)));
		button("maximize", "Fit", "Zoom to show the whole board", () => this.fit());
	}

	/**
	 * Change the zoom, keeping the map point under the pointer (or the middle of
	 * the board) still. The board is laid out again on the next frame.
	 */
	private setZoom(z: number, at?: { clientX: number; clientY: number }, then?: () => void): void {
		const next = clampZoom(z);
		if (next === this.zoom && !then) return;
		this.zoom = next;
		this.saveZoom();
		this.zoomLabelEl?.querySelector("span")?.setText(zoomLabel(next));

		const sc = this.scroller;
		const map = this.map;
		if (sc && map && !this.zoomAnchor) {
			const r = sc.getBoundingClientRect();
			const offX = at ? at.clientX - r.left : sc.clientWidth / 2;
			const offY = at ? at.clientY - r.top : sc.clientHeight / 2;
			// Remember the point as a fraction of the map; turned back into a scroll position after the new layout.
			this.zoomAnchor = {
				fx: (sc.scrollLeft + offX) / map.width,
				fy: (sc.scrollTop + offY - HEADER_H) / map.height,
				offX,
				offY,
			};
		}
		if (this.zoomFrame !== null) cancelAnimationFrame(this.zoomFrame);
		this.zoomFrame = requestAnimationFrame(() => {
			this.zoomFrame = null;
			const anchor = this.zoomAnchor;
			this.zoomAnchor = null;
			this.render();
			const sc2 = this.scroller;
			const m2 = this.map;
			if (sc2 && m2 && anchor) {
				sc2.scrollLeft = Math.max(0, anchor.fx * m2.width - anchor.offX);
				sc2.scrollTop = Math.max(0, anchor.fy * m2.height + HEADER_H - anchor.offY);
			}
			then?.();
		});
	}

	private fit(): void {
		const sc = this.scroller;
		if (!sc) return;
		const snap = this.plugin.index.snapshot;
		const z = fitZoomBy(
			(z) => buildPlotlineMap(snap, this.metricsFor(z), this.mapOptions()),
			sc.clientWidth,
			sc.clientHeight - HEADER_H
		);
		this.setZoom(z, undefined, () => {
			if (!this.scroller) return;
			this.scroller.scrollLeft = 0;
			this.scroller.scrollTop = 0;
		});
	}

	// -----------------------------------------------------------------------
	// Dragging the background to move around
	// -----------------------------------------------------------------------

	/**
	 * Press on an empty part of the board and drag to move around. Cards,
	 * plotline names, chapter headers and buttons keep their own clicks and drags.
	 * The middle mouse button pans from anywhere.
	 */
	private makePannable(sc: HTMLElement): void {
		let pointerId: number | null = null;
		let startX = 0;
		let startY = 0;
		let startLeft = 0;
		let startTop = 0;

		sc.addEventListener("pointerdown", (evt) => {
			const onItem = (evt.target as HTMLElement).closest(
				".story-loom-card, .story-loom-map-label, .story-loom-map-col, button, a, input"
			);
			if (!(evt.button === 1 || (evt.button === 0 && !onItem))) return;
			// Not on the scrollbars.
			const r = sc.getBoundingClientRect();
			if (evt.clientX - r.left >= sc.clientWidth || evt.clientY - r.top >= sc.clientHeight) return;
			evt.preventDefault();
			pointerId = evt.pointerId;
			startX = evt.clientX;
			startY = evt.clientY;
			startLeft = sc.scrollLeft;
			startTop = sc.scrollTop;
			sc.setPointerCapture(evt.pointerId);
			sc.addClass("is-panning");
		});
		sc.addEventListener("pointermove", (evt) => {
			if (evt.pointerId !== pointerId) return;
			sc.scrollLeft = startLeft - (evt.clientX - startX);
			sc.scrollTop = startTop - (evt.clientY - startY);
		});
		const end = (evt: PointerEvent) => {
			if (evt.pointerId !== pointerId) return;
			pointerId = null;
			if (sc.hasPointerCapture(evt.pointerId)) sc.releasePointerCapture(evt.pointerId);
			sc.removeClass("is-panning");
		};
		sc.addEventListener("pointerup", end);
		sc.addEventListener("pointercancel", end);
		// No browser "auto-scroll" circle on middle click.
		sc.addEventListener("auxclick", (evt) => evt.button === 1 && evt.preventDefault());
	}

	private toolbarButton(bar: HTMLElement, icon: string, text: string, tip: string, onClick: () => void): void {
		const b = bar.createEl("button", { cls: "story-loom-board-tool", attr: { "aria-label": tip } });
		setIcon(b.createSpan(), icon);
		b.createSpan({ text });
		b.addEventListener("click", onClick);
	}

	private renderColumnHeader(header: HTMLElement, chapter: Chapter, x: number, width: number, i: number): void {
		const head = header.createDiv({ cls: "story-loom-map-col" });
		head.toggleClass("is-alt", i % 2 === 1);
		head.toggleClass("is-interlude", chapter.interlude);
		head.style.left = `${x}px`;
		head.style.width = `${width}px`;
		head.createSpan({ cls: "story-loom-board-col-num", text: headerTag(chapter) });
		head.createSpan({ cls: "story-loom-board-col-title", text: chapter.title });
		head.setAttr(
			"aria-label",
			(chapter.interlude ? `Open interlude ${chapter.title}` : `Open chapter ${chapter.number ?? ""} ${chapter.title}`).replace(/\s+/g, " ")
		);
		if (chapter.duplicateNumber) {
			const badge = head.createSpan({ cls: "story-loom-board-badge" });
			setIcon(badge, "alert-triangle");
			badge.setAttr("aria-label", `Another chapter is also number ${chapter.number}`);
		}
		head.createSpan({ cls: "story-loom-board-col-words", text: formatWordCount(chapter.words) });
		this.makeClickable(head, (evt) => void this.openChapter(chapter, 0, evt));
		this.makeDraggable(head, i);
	}

	// -----------------------------------------------------------------------
	// Dragging chapter headers to reorder chapters
	// -----------------------------------------------------------------------

	/**
	 * Press on a header and move the mouse to drag it. Uses plain pointer events
	 * rather than HTML5 drag and drop, which Obsidian's own file dragging gets in
	 * the way of. A press without moving is still a click that opens the chapter.
	 */
	private makeDraggable(head: HTMLElement, i: number): void {
		if (this.plugin.index.snapshot.chapters.length < 2 || this.plugin.reordering) return;
		head.addClass("is-draggable");
		head.setAttr("aria-label", `${head.getAttr("aria-label") ?? ""} (drag to move it)`.trim());

		let startX = 0;
		let pointerId: number | null = null;
		let dragging = false;
		let before: number | null = null;
		let swallowClick = false;

		// Stop the click that follows a drag from opening the chapter.
		head.addEventListener(
			"click",
			(evt) => {
				if (!swallowClick) return;
				swallowClick = false;
				evt.stopImmediatePropagation();
				evt.preventDefault();
			},
			true
		);

		head.addEventListener("pointerdown", (evt) => {
			if (evt.button !== 0 || this.plugin.reordering) return;
			startX = evt.clientX;
			pointerId = evt.pointerId;
			dragging = false;
			before = null;
		});

		head.addEventListener("pointermove", (evt) => {
			if (pointerId !== evt.pointerId) return;
			const dx = evt.clientX - startX;
			if (!dragging) {
				if (Math.abs(dx) < 6) return;
				dragging = true;
				head.setPointerCapture(evt.pointerId);
				head.addClass("is-dragging");
				document.body.addClass("story-loom-is-dragging");
			}
			evt.preventDefault();
			this.autoScroll(evt.clientX);
			head.style.transform = `translateX(${evt.clientX - startX}px)`;
			before = this.dropIndex(evt.clientX, i);
			this.markDrop(before);
		});

		const finish = (evt: PointerEvent, cancelled: boolean) => {
			if (pointerId !== evt.pointerId) return;
			pointerId = null;
			if (!dragging) return;
			dragging = false;
			swallowClick = true;
			window.setTimeout(() => (swallowClick = false), 0);
			if (head.hasPointerCapture(evt.pointerId)) head.releasePointerCapture(evt.pointerId);
			head.style.transform = "";
			head.removeClass("is-dragging");
			document.body.removeClass("story-loom-is-dragging");
			this.markDrop(null);
			if (cancelled || before === null || before === i || before === i + 1) return; // no move
			const chapters = this.plugin.index.snapshot.chapters;
			void this.plugin.reorderChapters(moveItem(chapters, i, before), chapters[i]);
		};
		head.addEventListener("pointerup", (evt) => finish(evt, false));
		head.addEventListener("pointercancel", (evt) => finish(evt, true));
	}

	/** The column index the dragged chapter would be placed before, from the pointer's x. */
	private dropIndex(clientX: number, from: number): number {
		const heads = this.headerCols();
		for (let j = 0; j < heads.length; j++) {
			if (j === from) continue;
			const r = heads[j].getBoundingClientRect();
			if (clientX < r.left + r.width / 2) return j;
		}
		return heads.length;
	}

	/** Show a bar where the chapter would land. */
	private markDrop(before: number | null): void {
		const heads = this.headerCols();
		heads.forEach((h) => h.removeClass("is-drop-before", "is-drop-after"));
		if (before === null) return;
		if (before < heads.length) heads[before].addClass("is-drop-before");
		else heads[heads.length - 1]?.addClass("is-drop-after");
	}

	private headerCols(): HTMLElement[] {
		return Array.from(this.contentEl.querySelectorAll<HTMLElement>(".story-loom-map-col"));
	}

	/** Scroll the board sideways while dragging near its left or right edge. */
	private autoScroll(clientX: number): void {
		if (!this.scroller) return;
		const r = this.scroller.getBoundingClientRect();
		const edge = 48;
		if (clientX < r.left + edge) this.scroller.scrollLeft -= 12;
		else if (clientX > r.right - edge) this.scroller.scrollLeft += 12;
	}

	private renderLine(svg: SVGSVGElement, canvas: HTMLElement, line: MapLine, all: MapLine[]): void {
		const color = line.color;

		const path = document.createElementNS(SVG_NS, "path");
		const overhang = this.overhang();
		path.setAttribute("d", `M ${line.startX - overhang} ${line.y} H ${line.endX + overhang}`);
		path.setAttribute("class", `story-loom-map-line is-${line.kind}${line.isMain ? " is-main" : ""}`);
		if (color) path.style.stroke = color;
		svg.appendChild(path);

		// Name above the start of the line.
		const label = canvas.createDiv({ cls: `story-loom-map-label is-${line.kind}` });
		label.toggleClass("is-main", line.isMain);
		label.style.left = `${line.startX}px`;
		const z = this.zoom;
		if (isCompact(z) || z === 1) {
			label.style.top = `${line.top + 2}px`;
		} else {
			// Shrinks with the board, like the cards.
			label.style.top = `${line.top + 2 * z}px`;
			label.style.transform = `scale(${z})`;
		}
		if (color) label.style.setProperty("--sl-line-color", color);
		label.createSpan({ cls: "story-loom-map-swatch" });
		label.createSpan({ cls: "story-loom-map-name", text: line.name });

		if (line.kind === "plotline" && line.plotline) {
			const plotline = line.plotline;
			label.setAttr("aria-label", `Open "${plotline.name}" (right-click for merge, split and unlink)`);
			this.makeClickable(label, (evt) => this.openPath(plotline.path, evt));
			const children = all.filter((l) => l.parents.includes(line.key)).map((l) => l.name);
			const parents = line.parents.map((k) => all.find((l) => l.key === k)?.name ?? k);
			label.addEventListener("contextmenu", (evt) => this.plotlineMenu(evt, plotline.name, parents, children, line.isMain ? null : plotline.path));
		} else if (line.kind === "unknown") {
			const btn = label.createEl("button", { text: "Create plotline" });
			btn.setAttr("aria-label", `"${line.name}" is used in a chapter but has no plotline note`);
			btn.addEventListener("click", (evt) => {
				evt.stopPropagation();
				void this.createPlotline(line.name);
			});
		}

		for (const card of line.cards) this.renderCard(canvas, line, card);
	}

	private renderCard(canvas: HTMLElement, line: MapLine, card: MapCard): void {
		const { scene, chapter } = card;
		const el = canvas.createDiv({ cls: `story-loom-card is-${line.kind}` });
		el.style.left = `${card.x}px`;
		el.style.top = `${card.y}px`;
		const z = this.zoom;
		if (isCompact(z)) {
			// One line: status dot and the whole title, at normal text size.
			el.style.width = `${card.w}px`;
			el.style.height = `${card.h}px`;
		} else {
			// Drawn at full size and shrunk to the layout's card size.
			el.style.width = `${CARD_W}px`;
			el.style.height = `${CARD_H}px`;
			if (z !== 1) el.style.transform = `scale(${z})`;
		}
		if (line.color) el.style.setProperty("--sl-line-color", line.color);

		const top = el.createDiv({ cls: "story-loom-card-top" });
		const dot = top.createSpan({ cls: `story-loom-status-dot is-${scene.status}` });
		dot.setAttr("aria-label", STATUS_LABEL[scene.status]);
		top.createSpan({ cls: "story-loom-card-title", text: card.title });

		if (scene.pov.length) {
			const pov = el.createDiv({ cls: "story-loom-card-meta" });
			setIcon(pov.createSpan({ cls: "story-loom-card-icon" }), "eye");
			pov.createSpan({ text: scene.pov.map((p) => p.name).join(", ") });
		}
		if (scene.summary) {
			el.createDiv({ cls: "story-loom-card-summary", text: scene.summary }).setAttr("title", scene.summary);
		}

		el.setAttr("aria-label", `Open "${card.title}" in chapter ${chapter.number ?? ""}`.replace(/\s+/g, " "));
		this.makeClickable(el, (evt) => void this.openChapter(chapter, scene.line, evt));
	}

	// -----------------------------------------------------------------------
	// Actions
	// -----------------------------------------------------------------------

	/** `makeMainPath`: offer "Make this the main plotline" for this note (null = it already is, or can't be). */
	private plotlineMenu(evt: MouseEvent, name: string, parents: string[], children: string[], makeMainPath: string | null = null): void {
		evt.preventDefault();
		const menu = new Menu();
		if (makeMainPath) {
			menu.addItem((i) =>
				i.setTitle("Make this the main plotline").setIcon("align-center-horizontal").onClick(() => void this.setMainPlotline(makeMainPath))
			);
			menu.addSeparator();
		}
		menu.addItem((i) =>
			i.setTitle("Merge with other plotlines…").setIcon("git-merge").onClick(() =>
				new MergePlotlinesModal(this.app, this.plugin, name).open()
			)
		);
		menu.addItem((i) =>
			i.setTitle("Split into branches…").setIcon("git-fork").onClick(() =>
				new SplitPlotlineModal(this.app, this.plugin, name).open()
			)
		);
		if (parents.length || children.length) menu.addSeparator();
		for (const parent of parents) {
			menu.addItem((i) =>
				i.setTitle(`Unlink from "${parent}"`).setIcon("unlink").onClick(() => void this.unlink(parent, name))
			);
		}
		for (const child of children) {
			menu.addItem((i) =>
				i.setTitle(`Unlink "${child}"`).setIcon("unlink").onClick(() => void this.unlink(name, child))
			);
		}
		menu.showAtMouseEvent(evt);
	}

	private async unlink(parent: string, child: string): Promise<void> {
		try {
			await unlinkPlotlines(this.app, this.plugin.index, parent, child);
			new Notice(`"${child}" no longer continues from "${parent}".`);
		} catch (e) {
			console.error("Story Loom: couldn't unlink plotlines", e);
			new Notice("Couldn't unlink those plotlines.");
		}
	}

	/** Click or Enter/Space opens. Ctrl/Cmd-click opens in a new tab. */
	private makeClickable(el: HTMLElement, open: (evt: MouseEvent | KeyboardEvent) => void): void {
		el.addClass("is-clickable");
		el.tabIndex = 0;
		el.addEventListener("click", (evt) => open(evt));
		el.addEventListener("keydown", (evt) => {
			if (evt.key === "Enter" || evt.key === " ") {
				evt.preventDefault();
				open(evt);
			}
		});
	}

	/** A new tab on Ctrl/Cmd-click, else an open note tab (never the board itself). */
	private leafFor(evt: MouseEvent | KeyboardEvent): WorkspaceLeaf {
		const mod = Keymap.isModEvent(evt);
		if (mod) return this.app.workspace.getLeaf(mod);
		return this.app.workspace.getLeavesOfType("markdown")[0] ?? this.app.workspace.getLeaf("tab");
	}

	private openPath(path: string, evt: MouseEvent | KeyboardEvent): void {
		const file = this.app.vault.getAbstractFileByPath(path);
		if (file instanceof TFile) void this.leafFor(evt).openFile(file);
	}

	/** Open a chapter with the cursor at the start of the scene's text. */
	private async openChapter(chapter: Chapter, line: number, evt: MouseEvent | KeyboardEvent): Promise<void> {
		const file = this.app.vault.getAbstractFileByPath(chapter.path);
		if (!(file instanceof TFile)) return;
		const leaf = this.leafFor(evt);
		await leaf.openFile(file, { active: true, eState: { line } });

		const view = leaf.view;
		if (!(view instanceof MarkdownView) || view.getMode() !== "source") return;
		const editor = view.editor;
		// Skip the scene break line and blank lines, so the divider stays drawn.
		let target = Math.min(line, editor.lastLine());
		if (/^\s*%%\s*scene/i.test(editor.getLine(target))) target++;
		while (target < editor.lastLine() && editor.getLine(target).trim() === "") target++;
		const pos = { line: target, ch: 0 };
		editor.setCursor(pos);
		editor.scrollIntoView({ from: pos, to: pos }, true);
		editor.focus();
	}

	private newChapter(): void {
		new NewChapterModal(this.app, this.plugin.settings, this.plugin.index).open();
	}

	private async createPlotline(name: string): Promise<void> {
		try {
			const note = await createPlotlineNote(this.app, this.plugin.settings, this.plugin.index, name);
			new Notice(note ? `Created plotline note "${note.basename}".` : `A note called "${name}" already exists.`);
		} catch (e) {
			console.error("Story Loom: couldn't create plotline", e);
			new Notice(`Couldn't create plotline "${name}".`);
		}
	}
}
