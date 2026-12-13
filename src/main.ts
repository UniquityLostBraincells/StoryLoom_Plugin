import { Notice, Plugin, TFile } from "obsidian";
import { StoryIndex } from "./model/index";
import type { Chapter } from "./model/types";
import { NewChapterModal } from "./modals/newChapter";
import { SceneBreakModal } from "./modals/sceneBreak";
import { AppearancesModal } from "./modals/appearancesCheck";
import { PairsModal } from "./modals/pairsCheck";
import { RelationsModal } from "./modals/relationsCheck";
import { hasNoStoryFolders, runSetup } from "./ops/setup";
import { applyReorder } from "./ops/renumber";
import { folderOf } from "./ops/renumberPlan";
import { chapterFileName, padWidth } from "./model/format";
import { sceneDividerEditorExtension, sceneDividerPostProcessor } from "./views/sceneDivider";
import { BOARD_VIEW_TYPE, BoardView } from "./views/board";
import { GRAPH_VIEW_TYPE, GraphView } from "./views/graph";
import {
	DEFAULT_SETTINGS,
	StoryLoomSettingTab,
	type StoryLoomSettings,
} from "./settings";

export default class StoryLoomPlugin extends Plugin {
	settings: StoryLoomSettings = structuredClone(DEFAULT_SETTINGS);
	index!: StoryIndex;
	/** Plotlines used by chapters that were just deleted; checked after the next rebuild. */
	private plotlinesToCheck = new Set<string>();
	/** Character notes in the POV/cast of chapters that were just deleted. */
	private charactersToCheck = new Set<string>();
	/** True while chapters are being renumbered and renamed from the board. */
	reordering = false;
	/** Each chapter's "number|title" at the last rebuild, by path. Used to spot hand edits. */
	private chapterKeys = new Map<string, string>();
	/** Waiting or showing "rename to match?" offers, by chapter path. */
	private renameTimers = new Map<string, number>();
	private renameNotices = new Map<string, Notice>();

	async onload(): Promise<void> {
		await this.loadSettings();
		this.addSettingTab(new StoryLoomSettingTab(this.app, this));

		this.index = new StoryIndex(this.app, () => this.settings);
		this.registerIndexEvents();

		// Show scene breaks as a styled divider while editing and in Reading view.
		this.registerEditorExtension(sceneDividerEditorExtension(this.index));
		this.registerMarkdownPostProcessor(sceneDividerPostProcessor(this.index));

		this.addCommand({
			id: "new-chapter",
			name: "New chapter",
			callback: () => new NewChapterModal(this.app, this.settings, this.index).open(),
		});

		this.addCommand({
			id: "insert-scene-break",
			name: "Insert scene break",
			// Only offered when a chapter note is open in the editor.
			editorCheckCallback: (checking, editor, ctx) => {
				const file = ctx.file;
				if (!file || !this.index.isChapter(file)) return false;
				if (!checking) new SceneBreakModal(this.app, editor, this.settings, this.index).open();
				return true;
			},
		});

		this.addCommand({
			id: "set-up-story",
			name: "Set up this story",
			callback: () => void this.runSetup(),
		});

		this.registerView(BOARD_VIEW_TYPE, (leaf) => new BoardView(leaf, this));
		this.addCommand({
			id: "open-plotline-board",
			name: "Open plotline board",
			callback: () => void this.openBoard(),
		});

		this.registerView(GRAPH_VIEW_TYPE, (leaf) => new GraphView(leaf, this));
		this.addCommand({
			id: "open-relationship-graph",
			name: "Open relationship graph",
			callback: () => void this.openView(GRAPH_VIEW_TYPE),
		});

		// TEMPORARY (stage 2, step 1): check who the index finds in each scene.
		this.addCommand({
			id: "show-appearances",
			name: "Show who appears in this chapter",
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				const chapter = file ? this.index.snapshot.chapters.find((c) => c.path === file.path) : null;
				if (!chapter) return false;
				if (!checking) new AppearancesModal(this.app, chapter).open();
				return true;
			},
		});

		// TEMPORARY (stage 2, step 2): check which characters share scenes.
		this.addCommand({
			id: "show-pairs",
			name: "Show which characters share scenes",
			callback: () => new PairsModal(this.app, this.index.snapshot).open(),
		});

		// TEMPORARY (stage 2, step 3): check family and factions.
		this.addCommand({
			id: "show-relations",
			name: "Show family and factions",
			callback: () => new RelationsModal(this.app, this.index.snapshot).open(),
		});

		console.log("Story Loom loaded");
	}

	onunload(): void {
		// Everything registered through this.register*/addCommand/addSettingTab
		// is removed automatically by Obsidian when the plugin unloads.
		this.index?.requestRebuild.cancel();
		for (const t of this.renameTimers.values()) window.clearTimeout(t);
		for (const n of this.renameNotices.values()) n.hide();
		console.log("Story Loom unloaded");
	}

	/** Keep the story index up to date as notes change. */
	private registerIndexEvents(): void {
		const { vault, metadataCache, workspace } = this.app;

		// Build once Obsidian has finished loading the vault.
		workspace.onLayoutReady(() => {
			void this.index.rebuild();
			this.offerSetupOnce();

			// Frontmatter or text of a note changed.
			this.registerEvent(
				metadataCache.on("changed", (file) => {
					if (this.index.isRelevant(file)) this.index.requestRebuild();
				})
			);
			// Notes or folders added, removed or moved. (Registered after layout-ready
			// so we don't get one "create" event per file while the vault loads.)
			this.registerEvent(
				vault.on("create", (f) => this.index.isStructural(f) && this.index.requestRebuild())
			);
			this.registerEvent(
				vault.on("delete", (f) => {
					if (!this.index.isStructural(f)) return;
					// Remember the plotlines this chapter used, before the index forgets it.
					const chapter = f instanceof TFile ? this.index.snapshot.chapters.find((c) => c.path === f.path) : null;
					if (chapter) {
						for (const scene of chapter.scenes) {
							if (scene.plotlineKey) this.plotlinesToCheck.add(scene.plotlineKey);
						}
						for (const path of this.charactersIn(chapter)) this.charactersToCheck.add(path);
					}
					this.index.requestRebuild();
				})
			);
			this.registerEvent(this.index.on("changed", () => this.askAboutUnusedNotes()));
			this.registerEvent(this.index.on("changed", () => this.checkChapterNames()));
			this.registerEvent(
				vault.on("rename", (f, oldPath) => {
					this.moveGraphPosition(oldPath, f.path);
					if (this.index.isStructural(f)) this.index.requestRebuild();
				})
			);
		});
	}

	/** Show the board: switch to it if it's already open, else open it in a new tab. */
	async openBoard(): Promise<void> {
		await this.openView(BOARD_VIEW_TYPE);
	}

	/** Switch to a Story Loom view if it's already open, else open it in a new tab. */
	async openView(type: string): Promise<void> {
		const { workspace } = this.app;
		let leaf = workspace.getLeavesOfType(type)[0];
		if (!leaf) {
			leaf = workspace.getLeaf("tab");
			await leaf.setViewState({ type, active: true });
		}
		await workspace.revealLeaf(leaf);
	}

	/** A character note was renamed or moved: keep its dot where it was dragged in the graph. */
	private moveGraphPosition(oldPath: string, newPath: string): void {
		const positions = this.settings.graphPositions;
		if (!positions[oldPath] || oldPath === newPath) return;
		positions[newPath] = positions[oldPath];
		delete positions[oldPath];
		void this.saveData(this.settings);
	}

	async loadSettings(): Promise<void> {
		const saved = ((await this.loadData()) ?? {}) as Partial<StoryLoomSettings>;
		// Merge folder names separately so a missing key falls back to its default.
		this.settings = {
			...structuredClone(DEFAULT_SETTINGS),
			...saved,
			folders: { ...DEFAULT_SETTINGS.folders, ...(saved.folders ?? {}) },
		};
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
		// Folder names may have changed.
		this.index?.requestRebuild();
	}

	// -----------------------------------------------------------------------
	// Reordering chapters and keeping file names in sync
	// -----------------------------------------------------------------------

	/** Renumber and rename chapters so they follow `order` (all chapters, new reading order). */
	async reorderChapters(order: Chapter[], moved: Chapter): Promise<void> {
		if (this.reordering) {
			new Notice("Story Loom is still moving chapters. Try again in a moment.");
			return;
		}
		this.reordering = true;
		try {
			const r = await applyReorder(this.app, this.settings, order);
			const num = r.changes.find((c) => c.path === moved.path)?.number ?? moved.number;
			const renumbered = r.changes.filter((c) => c.numberChanged).length;
			new Notice(
				`Moved "${moved.title}" to chapter ${num}. ` +
					`${renumbered} ${renumbered === 1 ? "chapter" : "chapters"} renumbered, ` +
					`${r.renamed} ${r.renamed === 1 ? "file" : "files"} renamed.`
			);
			if (r.errors.length) {
				console.error("Story Loom: problems while moving chapters", r.errors);
				const msg = createFragment((el) => {
					el.createEl("strong", { text: "Some chapters couldn't be updated" });
					for (const err of r.errors) el.createDiv({ text: err });
				});
				new Notice(msg, 0);
			}
		} catch (e) {
			console.error("Story Loom: couldn't move chapter", e);
			new Notice(`Couldn't move the chapter. ${e instanceof Error ? e.message : String(e)}`, 10000);
		} finally {
			// Give Obsidian a moment to catch up before watching for hand edits again.
			// registerInterval clears it if the plugin is turned off first.
			const t = window.setTimeout(() => {
				this.reordering = false;
				this.index.requestRebuild();
			}, 1500);
			this.registerInterval(t);
		}
	}

	/**
	 * After each rebuild: if a chapter's number or title changed (an edit by hand)
	 * and its file name no longer matches, offer to rename the file.
	 */
	private checkChapterNames(): void {
		const next = new Map<string, string>();
		for (const c of this.index.snapshot.chapters) {
			const key = `${c.number}|${c.title}`;
			next.set(c.path, key);
			const prev = this.chapterKeys.get(c.path);
			if (this.reordering || prev === undefined || prev === key) continue;
			if (this.expectedBasename(c) !== null) this.scheduleRenameOffer(c.path);
		}
		this.chapterKeys = next;
	}

	/** The file name (no ".md") this chapter should have, or null if it already has it. */
	private expectedBasename(c: Chapter): string | null {
		if (c.number === null) return null;
		const biggest = Math.max(0, ...this.index.snapshot.chapters.map((x) => x.number ?? 0));
		const name = chapterFileName(c.number, c.title, padWidth(this.settings.padding, biggest));
		return name === c.basename ? null : name;
	}

	/** Wait until typing stops, then offer the rename. */
	private scheduleRenameOffer(path: string): void {
		const old = this.renameTimers.get(path);
		if (old !== undefined) window.clearTimeout(old);
		this.renameNotices.get(path)?.hide();
		this.renameNotices.delete(path);
		this.renameTimers.set(
			path,
			window.setTimeout(() => {
				this.renameTimers.delete(path);
				this.offerRename(path);
			}, 2000)
		);
	}

	private offerRename(path: string): void {
		if (this.reordering) return;
		const chapter = this.index.snapshot.chapters.find((c) => c.path === path);
		const file = this.app.vault.getAbstractFileByPath(path);
		if (!chapter || !(file instanceof TFile)) return;
		const name = this.expectedBasename(chapter);
		if (name === null) return;

		let yes!: HTMLButtonElement;
		let no!: HTMLButtonElement;
		const msg = createFragment((el) => {
			el.createEl("strong", { text: `Chapter ${chapter.number} · ${chapter.title}` });
			el.createDiv({ text: `The file is still called "${file.basename}". Rename it to "${name}" to match?` });
			const buttons = el.createDiv({ cls: "story-loom-notice-buttons" });
			yes = buttons.createEl("button", { text: "Rename", cls: "mod-cta" });
			no = buttons.createEl("button", { text: "Keep the old name" });
		});
		const notice = new Notice(msg, 0);
		this.renameNotices.set(path, notice);
		const close = () => {
			notice.hide();
			if (this.renameNotices.get(path) === notice) this.renameNotices.delete(path);
		};

		yes.addEventListener("click", (e) => {
			e.stopPropagation();
			close();
			const folder = folderOf(file.path);
			const target = `${folder === "" ? "" : folder + "/"}${name}.md`;
			const existing = this.app.vault.getAbstractFileByPath(target);
			if (existing && existing !== file) {
				new Notice(`Couldn't rename: a note called "${target}" already exists.`);
				return;
			}
			void this.app.fileManager.renameFile(file, target).then(
				() => new Notice(`Renamed to "${name}".`),
				(err) => {
					console.error("Story Loom: couldn't rename chapter", err);
					new Notice(`Couldn't rename "${file.basename}".`);
				}
			);
		});
		no.addEventListener("click", (e) => {
			e.stopPropagation();
			close();
		});
	}

	/** Character note paths for everyone in a chapter's POV and cast lists. */
	private charactersIn(chapter: Chapter): string[] {
		const paths = new Set<string>();
		for (const scene of chapter.scenes) {
			for (const c of [...scene.pov, ...scene.cast]) {
				const entity = this.index.findEntity(c.name, "character");
				if (entity) paths.add(entity.path);
			}
		}
		return [...paths];
	}

	/**
	 * After chapters are deleted: for each plotline or character they used that
	 * no remaining chapter uses, ask whether to delete its note (to the trash).
	 */
	private askAboutUnusedNotes(): void {
		if (this.plotlinesToCheck.size === 0 && this.charactersToCheck.size === 0) return;
		const plotlineKeys = [...this.plotlinesToCheck];
		const characterPaths = [...this.charactersToCheck];
		this.plotlinesToCheck.clear();
		this.charactersToCheck.clear();

		const snap = this.index.snapshot;
		for (const key of plotlineKeys) {
			const plotline = snap.plotlines.find((p) => p.key === key);
			if (!plotline) continue;
			const stillUsed = snap.chapters.some((c) => c.scenes.some((s) => s.plotlineKey === key));
			if (!stillUsed) this.askToTrash(plotline.path, `No chapters use "${plotline.name}" any more`, "plotline");
		}

		if (characterPaths.length) {
			const appearing = new Set(snap.chapters.flatMap((c) => this.charactersIn(c)));
			for (const path of characterPaths) {
				const isCharacter = snap.entities.some((e) => e.path === path && e.type === "character");
				if (isCharacter && !appearing.has(path)) {
					const name = path.split("/").pop()!.replace(/\.md$/i, "");
					this.askToTrash(path, `"${name}" no longer appears in any chapter`, "character");
				}
			}
		}
	}

	/** A notice with Delete / Keep. Delete moves the note to the trash (recoverable). */
	private askToTrash(path: string, heading: string, kind: "plotline" | "character"): void {
		const file = this.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) return;

		let del!: HTMLButtonElement;
		let keep!: HTMLButtonElement;
		const msg = createFragment((el) => {
			el.createEl("strong", { text: heading });
			el.createDiv({ text: `Delete the ${kind} note? It goes to the trash, so you can get it back.` });
			const buttons = el.createDiv({ cls: "story-loom-notice-buttons" });
			del = buttons.createEl("button", { text: "Delete", cls: "mod-warning" });
			keep = buttons.createEl("button", { text: "Keep" });
		});
		const notice = new Notice(msg, 0);
		del.addEventListener("click", (e) => {
			e.stopPropagation();
			notice.hide();
			void this.app.fileManager.trashFile(file).then(
				() => new Notice(`Moved "${file.basename}" to the trash.`),
				(err) => {
					console.error(`Story Loom: couldn't delete ${kind} note`, err);
					new Notice(`Couldn't delete "${file.basename}".`);
				}
			);
		});
		keep.addEventListener("click", (e) => {
			e.stopPropagation();
			notice.hide();
		});
	}

	/** Create the missing story folders, then say what happened. */
	async runSetup(): Promise<void> {
		try {
			const r = await runSetup(this.app, this.settings);
			this.settings.setupPromptShown = true;
			await this.saveData(this.settings);

			const msg = createFragment((frag) => {
				frag.createEl("strong", { text: "Story Loom: setup finished" });
				frag.createDiv({
					text: r.createdFolders.length
						? `Created folders: ${r.createdFolders.join(", ")}`
						: "Nothing to create. All the folders were already there.",
				});
				if (r.errors.length) frag.createDiv({ text: `Problems: ${r.errors.join("; ")}` });
			});
			new Notice(msg, 12000);
			if (r.errors.length) console.error("Story Loom: setup problems", r.errors);

		} catch (e) {
			new Notice(`Story Loom: setup failed. ${e instanceof Error ? e.message : String(e)}`);
			console.error("Story Loom: setup failed", e);
		}
	}

	/** In a vault with none of the story folders, offer setup once. */
	private offerSetupOnce(): void {
		if (this.settings.setupPromptShown || !hasNoStoryFolders(this.app, this.settings)) return;
		this.settings.setupPromptShown = true;
		void this.saveData(this.settings);

		let yes!: HTMLButtonElement;
		let no!: HTMLButtonElement;
		const msg = createFragment((el) => {
			el.createEl("strong", { text: "Welcome to Story Loom" });
			el.createDiv({ text: "Create the folders for this story (Chapters, Plotlines, Characters and so on)? Nothing you already have is changed." });
			const buttons = el.createDiv({ cls: "story-loom-notice-buttons" });
			yes = buttons.createEl("button", { text: "Set up", cls: "mod-cta" });
			no = buttons.createEl("button", { text: "Not now" });
		});
		// Stays until a button is clicked (or the notice itself is clicked).
		const notice = new Notice(msg, 0);
		yes.addEventListener("click", (e) => {
			e.stopPropagation();
			notice.hide();
			void this.runSetup();
		});
		no.addEventListener("click", (e) => {
			e.stopPropagation();
			notice.hide();
			new Notice("You can run it any time: Story Loom: Set up this story.");
		});
	}
}
