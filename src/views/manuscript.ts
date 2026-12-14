/**
 * The manuscript reading view (stage 3, step 2b): every chapter stitched
 * together in reading order, formatted and read-only, for reading the book
 * end to end. It shows the same clean text compile writes (see
 * model/compile.ts), live, without writing any file.
 *
 * It only reads chapters. Clicking a chapter heading opens that chapter.
 */

import { Component, ItemView, Keymap, MarkdownRenderer, Menu, TFile, WorkspaceLeaf, debounce, setIcon } from "obsidian";
import type StoryLoomPlugin from "../main";
import { COMPILE_SCOPES, SCENE_SEPARATOR, chapterLabel, cleanChapterScenes, type CompileScope } from "../model/compile";
import type { Chapter } from "../model/types";
import { formatWordCount } from "../model/wordCount";
import { chaptersInScope } from "../ops/compile";

export const MANUSCRIPT_VIEW_TYPE = "story-loom-manuscript";

/** Wait this long after the story changes before redrawing. */
const REDRAW_DELAY_MS = 600;

/** One drawn chapter, kept while its text doesn't change. */
interface DrawnChapter {
	/** Heading, word count and clean text: if this is the same, nothing needs redrawing. */
	signature: string;
	el: HTMLElement;
	/** Owns what MarkdownRenderer made for this chapter, so it can be cleaned up. */
	component: Component;
}

export class ManuscriptView extends ItemView {
	private chosen: CompileScope = "all";
	private countEl!: HTMLElement;
	private contentsBtn!: HTMLButtonElement;
	private scroller!: HTMLElement;
	private page!: HTMLElement;
	private drawn = new Map<string, DrawnChapter>();
	/** Chapters shown right now, in order (for the contents menu). */
	private shown: Chapter[] = [];
	/** Redraws run one after another, never at the same time. */
	private queue: Promise<void> = Promise.resolve();
	private closed = false;

	private readonly requestRedraw = debounce(() => void this.redraw(), REDRAW_DELAY_MS, true);

	constructor(
		leaf: WorkspaceLeaf,
		private plugin: StoryLoomPlugin
	) {
		super(leaf);
	}

	getViewType(): string {
		return MANUSCRIPT_VIEW_TYPE;
	}

	getDisplayText(): string {
		return "Manuscript";
	}

	getIcon(): string {
		return "book-open";
	}

	async onOpen(): Promise<void> {
		const el = this.contentEl;
		el.empty();
		el.addClass("story-loom-manuscript-view");

		// --- Top bar ---
		const bar = el.createDiv({ cls: "story-loom-board-bar" });
		bar.createDiv({ cls: "story-loom-board-heading", text: "Manuscript" });
		this.countEl = bar.createDiv({ cls: "story-loom-board-count" });

		const select = bar.createEl("select", { cls: "dropdown", attr: { "aria-label": "Which chapters to show" } });
		for (const { value, label } of COMPILE_SCOPES) select.createEl("option", { value, text: label });
		select.value = this.chosen;
		select.addEventListener("change", () => {
			this.chosen = select.value as CompileScope;
			void this.redraw();
		});

		this.contentsBtn = bar.createEl("button", { cls: "story-loom-board-tool", attr: { "aria-label": "Jump to a chapter" } });
		setIcon(this.contentsBtn.createSpan(), "list");
		this.contentsBtn.createSpan({ text: "Contents" });
		this.contentsBtn.addEventListener("click", (evt) => this.contentsMenu(evt));

		// --- The book ---
		this.scroller = el.createDiv({ cls: "story-loom-ms-scroll" });
		this.page = this.scroller.createDiv({ cls: "story-loom-ms-page markdown-rendered" });

		this.registerEvent(this.plugin.index.on("changed", () => this.requestRedraw()));
		await this.redraw();
	}

	async onClose(): Promise<void> {
		this.closed = true;
		this.requestRedraw.cancel();
		await this.queue;
		for (const d of this.drawn.values()) this.removeChild(d.component);
		this.drawn.clear();
		this.contentEl.empty();
	}

	// -----------------------------------------------------------------------
	// Drawing
	// -----------------------------------------------------------------------

	private redraw(): Promise<void> {
		this.queue = this.queue.then(() => this.redrawNow()).catch((e) => console.error("Story Loom: couldn't draw the manuscript", e));
		return this.queue;
	}

	private async redrawNow(): Promise<void> {
		if (this.closed) return;
		const snap = this.plugin.index.snapshot;
		const chapters = chaptersInScope(this.plugin.index, this.chosen);

		// Read every chapter first, then swap the page in one go.
		const texts: string[] = [];
		for (const c of chapters) {
			const file = this.app.vault.getAbstractFileByPath(c.path);
			texts.push(file instanceof TFile ? await this.app.vault.cachedRead(file) : "");
		}

		const keep = new Set<string>();
		const els: HTMLElement[] = [];
		for (const [i, c] of chapters.entries()) {
			const scenes = cleanChapterScenes(texts[i]);
			const label = chapterLabel(c.readerNumber, c.title, c.interlude);
			const signature = JSON.stringify([label, c.words, scenes]);
			let d = this.drawn.get(c.path);
			if (!d || d.signature !== signature) {
				if (d) this.removeChild(d.component);
				d = await this.drawChapter(c, label, scenes, signature);
				this.drawn.set(c.path, d);
				if (this.closed) return;
			}
			keep.add(c.path);
			els.push(d.el);
		}
		for (const [path, d] of this.drawn) {
			if (!keep.has(path)) {
				this.removeChild(d.component);
				this.drawn.delete(path);
			}
		}

		// Swapping in the same elements keeps the reading position.
		const top = this.scroller.scrollTop;
		if (els.length) this.page.replaceChildren(...els);
		else this.page.replaceChildren(this.emptyState(snap.chapters.length > 0));
		this.scroller.scrollTop = top;

		this.shown = chapters;
		this.contentsBtn.disabled = chapters.length === 0;
		const words = chapters.reduce((n, c) => n + c.words, 0);
		this.countEl.setText(
			chapters.length
				? `${chapters.length} ${chapters.length === 1 ? "chapter" : "chapters"} · ${formatWordCount(words)}`
				: ""
		);
	}

	private async drawChapter(c: Chapter, label: string, scenes: string[], signature: string): Promise<DrawnChapter> {
		const component = this.addChild(new Component());
		const el = createDiv({ cls: "story-loom-ms-chapter" });

		const head = el.createDiv({ cls: "story-loom-ms-heading is-clickable", attr: { role: "link", tabindex: "0" } });
		head.createEl("h1", { text: label });
		head.createDiv({ cls: "story-loom-ms-words", text: formatWordCount(c.words) });
		head.setAttr("aria-label", `Open ${label}`);
		const open = (evt: MouseEvent | KeyboardEvent) => void this.openChapter(c, evt);
		head.addEventListener("click", open);
		head.addEventListener("keydown", (evt) => {
			if (evt.key === "Enter" || evt.key === " ") {
				evt.preventDefault();
				open(evt);
			}
		});

		if (scenes.length === 0) {
			el.createDiv({ cls: "story-loom-ms-empty-chapter", text: "Nothing written yet." });
		}
		for (const [i, scene] of scenes.entries()) {
			if (i > 0) el.createDiv({ cls: "story-loom-ms-break", text: SCENE_SEPARATOR });
			const body = el.createDiv({ cls: "story-loom-ms-scene" });
			await MarkdownRenderer.render(this.app, scene, body, c.path, component);
		}
		return { signature, el, component };
	}

	private emptyState(hasChapters: boolean): HTMLElement {
		const empty = createDiv({ cls: "story-loom-board-empty" });
		setIcon(empty.createDiv({ cls: "story-loom-board-empty-icon" }), "book-open");
		if (hasChapters) {
			empty.createEl("h3", { text: "No chapters match" });
			empty.createEl("p", { text: "Pick a different option above to see more chapters." });
		} else {
			empty.createEl("h3", { text: "Your book will appear here" });
			empty.createEl("p", { text: "Write a chapter and it shows up here, ready to read from start to finish." });
		}
		return empty;
	}

	// -----------------------------------------------------------------------
	// Actions
	// -----------------------------------------------------------------------

	/** Jump to any shown chapter. */
	private contentsMenu(evt: MouseEvent): void {
		const menu = new Menu();
		for (const c of this.shown) {
			menu.addItem((item) =>
				item.setTitle(chapterLabel(c.readerNumber, c.title, c.interlude)).onClick(() => {
					this.drawn.get(c.path)?.el.scrollIntoView({ block: "start" });
				})
			);
		}
		menu.showAtMouseEvent(evt);
	}

	/** Open the chapter in a note tab (a new tab on Ctrl/Cmd-click), never in place of this view. */
	private async openChapter(c: Chapter, evt: MouseEvent | KeyboardEvent): Promise<void> {
		const file = this.app.vault.getAbstractFileByPath(c.path);
		if (!(file instanceof TFile)) return;
		const mod = Keymap.isModEvent(evt);
		const leaf = mod
			? this.app.workspace.getLeaf(mod)
			: this.app.workspace.getLeavesOfType("markdown")[0] ?? this.app.workspace.getLeaf("tab");
		await leaf.openFile(file, { active: true });
	}
}
