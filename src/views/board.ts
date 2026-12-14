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

import { ItemView, Keymap, MarkdownView, Menu, Notice, TFile, WorkspaceLeaf, setIcon } from "obsidian";
import type StoryLoomPlugin from "../main";
import { NewChapterModal } from "../modals/newChapter";
import { MergePlotlinesModal, SplitPlotlineModal } from "../modals/plotlineLinks";
import { CARD_H, CARD_W, type MapCard, type MapLine, buildPlotlineMap } from "../model/plotlineMap";
import type { Chapter } from "../model/types";
import { formatWordCount } from "../model/wordCount";
import { createPlotlineNote } from "../ops/chapters";
import { unlinkPlotlines } from "../ops/plotlines";
import { moveItem } from "../ops/renumberPlan";

export const BOARD_VIEW_TYPE = "story-loom-board";

const STATUS_LABEL = { idea: "Idea", draft: "Draft", done: "Done" } as const;
const SVG_NS = "http://www.w3.org/2000/svg";
/** How far a line reaches past its first and last card. */
const LINE_OVERHANG = 14;

export class BoardView extends ItemView {
	private scroller: HTMLElement | null = null;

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
		this.registerEvent(this.plugin.index.on("changed", () => this.render()));
		this.render();
	}

	async onClose(): Promise<void> {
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
		this.toolbarButton(bar, "git-merge", "Merge", "Make one plotline continue from others", () =>
			new MergePlotlinesModal(this.app, this.plugin).open()
		);
		this.toolbarButton(bar, "git-fork", "Split", "Branch one plotline into several", () =>
			new SplitPlotlineModal(this.app, this.plugin).open()
		);
		const newBtn = bar.createEl("button", { text: "New chapter", cls: "mod-cta" });
		newBtn.addEventListener("click", () => this.newChapter());

		if (snap.chapters.length === 0) {
			this.scroller = null;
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

		const map = buildPlotlineMap(snap);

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
		const header = this.scroller.createDiv({ cls: "story-loom-map-header" });
		header.style.width = `${map.width}px`;
		map.columns.forEach((col, i) => this.renderColumnHeader(header, col.chapter, col.x, col.width, i));

		const canvas = this.scroller.createDiv({ cls: "story-loom-map" });
		canvas.style.width = `${map.width}px`;
		canvas.style.height = `${map.height}px`;

		const svg = document.createElementNS(SVG_NS, "svg");
		svg.setAttribute("class", "story-loom-map-svg");
		svg.setAttribute("width", String(map.width));
		svg.setAttribute("height", String(map.height));
		canvas.appendChild(svg);

		// Shade every other chapter, so a chapter's cards read as a group.
		map.columns.forEach((col, i) => {
			if (i % 2 === 0) return;
			const r = document.createElementNS(SVG_NS, "rect");
			r.setAttribute("x", String(col.x));
			r.setAttribute("y", "0");
			r.setAttribute("width", String(col.width));
			r.setAttribute("height", String(map.height));
			r.setAttribute("class", "story-loom-map-band");
			svg.appendChild(r);
		});

		// Merge/split curves first, so lines and cards sit on top.
		for (const c of map.connections) {
			const x1 = c.x1 + LINE_OVERHANG;
			const x2 = c.x2 - LINE_OVERHANG;
			const bend = Math.max(40, Math.abs(x2 - x1) / 2);
			const path = document.createElementNS(SVG_NS, "path");
			path.setAttribute("d", `M ${x1} ${c.y1} C ${x1 + bend} ${c.y1}, ${x2 - bend} ${c.y2}, ${x2} ${c.y2}`);
			path.setAttribute("class", "story-loom-map-link");
			if (c.color) path.style.stroke = c.color;
			svg.appendChild(path);
		}

		for (const line of map.lines) this.renderLine(svg, canvas, line, map.lines);

		this.scroller.scrollLeft = scrollLeft;
		this.scroller.scrollTop = scrollTop;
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
		head.style.left = `${x}px`;
		head.style.width = `${width}px`;
		head.createSpan({ cls: "story-loom-board-col-num", text: chapter.number === null ? "–" : String(chapter.number) });
		head.createSpan({ cls: "story-loom-board-col-title", text: chapter.title });
		head.setAttr("aria-label", `Open chapter ${chapter.number ?? ""} ${chapter.title}`.replace(/\s+/g, " "));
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
		path.setAttribute("d", `M ${line.startX - LINE_OVERHANG} ${line.y} H ${line.endX + LINE_OVERHANG}`);
		path.setAttribute("class", `story-loom-map-line is-${line.kind}`);
		if (color) path.style.stroke = color;
		svg.appendChild(path);

		// Name above the start of the line.
		const label = canvas.createDiv({ cls: `story-loom-map-label is-${line.kind}` });
		label.style.left = `${line.startX}px`;
		label.style.top = `${line.top + 2}px`;
		if (color) label.style.setProperty("--sl-line-color", color);
		label.createSpan({ cls: "story-loom-map-swatch" });
		label.createSpan({ cls: "story-loom-map-name", text: line.name });

		if (line.kind === "plotline" && line.plotline) {
			const plotline = line.plotline;
			label.setAttr("aria-label", `Open "${plotline.name}" (right-click for merge, split and unlink)`);
			this.makeClickable(label, (evt) => this.openPath(plotline.path, evt));
			const children = all.filter((l) => l.parents.includes(line.key)).map((l) => l.name);
			const parents = line.parents.map((k) => all.find((l) => l.key === k)?.name ?? k);
			label.addEventListener("contextmenu", (evt) => this.plotlineMenu(evt, plotline.name, parents, children));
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
		el.style.width = `${CARD_W}px`;
		el.style.height = `${CARD_H}px`;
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

	private plotlineMenu(evt: MouseEvent, name: string, parents: string[], children: string[]): void {
		evt.preventDefault();
		const menu = new Menu();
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
