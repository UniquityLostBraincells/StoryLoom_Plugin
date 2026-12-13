import { Notice, Plugin, TFile } from "obsidian";
import { StoryIndex } from "./model/index";
import type { Chapter } from "./model/types";
import { NewChapterModal } from "./modals/newChapter";
import { SceneBreakModal } from "./modals/sceneBreak";
import { hasNoStoryFolders, runSetup } from "./ops/setup";
import { sceneDividerEditorExtension, sceneDividerPostProcessor } from "./views/sceneDivider";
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

		// TEMPORARY (step 2): lets you check the index is reading your notes.
		// Removed once the plotline board exists.
		this.addCommand({
			id: "debug-show-index",
			name: "Show story index (temporary test)",
			callback: () => this.showIndexSummary(),
		});

		console.log("Story Loom loaded");
	}

	onunload(): void {
		// Everything registered through this.register*/addCommand/addSettingTab
		// is removed automatically by Obsidian when the plugin unloads.
		this.index?.requestRebuild.cancel();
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
			this.registerEvent(
				vault.on("rename", (f) => this.index.isStructural(f) && this.index.requestRebuild())
			);
		});
	}

	private showIndexSummary(): void {
		const s = this.index.snapshot;
		const scenes = s.chapters.reduce((n, c) => n + c.scenes.length, 0);
		const unmatched = s.chapters
			.flatMap((c) => c.scenes)
			.filter((sc) => sc.plotline && !sc.plotlineKey)
			.map((sc) => sc.plotline!.name);

		const lines = [
			`Chapters: ${s.chapters.length} (${scenes} scenes)`,
			`Plotlines: ${s.plotlines.map((p) => p.name).join(", ") || "none"}`,
			`Characters/places/factions/lore: ${s.entities.length}`,
		];
		if (s.duplicateNumbers.length) lines.push(`⚠ Duplicate chapter numbers: ${s.duplicateNumbers.join(", ")}`);
		if (unmatched.length) lines.push(`Plotlines with no note: ${[...new Set(unmatched)].join(", ")}`);

		const msg = createFragment((frag) => {
			frag.createEl("strong", { text: "Story Loom" });
			for (const line of lines) frag.createDiv({ text: line });
		});
		new Notice(msg, 10000);
		// Full details for checking: open the developer console (Ctrl+Shift+I).
		console.log("Story Loom index", s);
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
