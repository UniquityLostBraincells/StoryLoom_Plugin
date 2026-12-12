import { Notice, Plugin } from "obsidian";
import {
	DEFAULT_SETTINGS,
	StoryLoomSettingTab,
	type StoryLoomSettings,
} from "./settings";

export default class StoryLoomPlugin extends Plugin {
	settings: StoryLoomSettings = structuredClone(DEFAULT_SETTINGS);

	async onload(): Promise<void> {
		await this.loadSettings();
		this.addSettingTab(new StoryLoomSettingTab(this.app, this));

		// Commands, the story index and the plotline board are added in later steps.
		console.log("Story Loom loaded");
	}

	onunload(): void {
		// Everything registered through this.register*/addCommand/addSettingTab
		// is removed automatically by Obsidian when the plugin unloads.
		console.log("Story Loom unloaded");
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
	}

	/** Placeholder: the real setup is built in step 4. */
	async runSetup(): Promise<void> {
		new Notice("Story Loom: setup isn't built yet. It arrives in step 4.");
	}
}
