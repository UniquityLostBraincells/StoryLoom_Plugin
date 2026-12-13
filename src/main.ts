import { Notice, Plugin } from "obsidian";
import { StoryIndex } from "./model/index";
import { NewChapterModal } from "./modals/newChapter";
import { SceneBreakModal } from "./modals/sceneBreak";
import { sceneDividerEditorExtension, sceneDividerPostProcessor } from "./views/sceneDivider";
import {
	DEFAULT_SETTINGS,
	StoryLoomSettingTab,
	type StoryLoomSettings,
} from "./settings";

export default class StoryLoomPlugin extends Plugin {
	settings: StoryLoomSettings = structuredClone(DEFAULT_SETTINGS);
	index!: StoryIndex;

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
				if (!checking) new SceneBreakModal(this.app, editor, this.index).open();
				return true;
			},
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
				vault.on("delete", (f) => this.index.isStructural(f) && this.index.requestRebuild())
			);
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

	/** Placeholder: the real setup is built in step 4. */
	async runSetup(): Promise<void> {
		new Notice("Story Loom: setup isn't built yet. It arrives in step 4.");
	}
}
