import { App, PluginSettingTab, Setting, normalizePath } from "obsidian";
import type StoryLoomPlugin from "./main";

/** The kinds of note that live in their own folder. */
export type FolderKey =
	| "chapters"
	| "characters"
	| "places"
	| "factions"
	| "lore"
	| "plotlines"
	| "manuscript";

/**
 * "auto" = as many digits as the biggest chapter number needs (minimum 2).
 * A number = always use at least that many digits.
 */
export type PaddingMode = "auto" | 2 | 3 | 4;

export interface StoryLoomSettings {
	folders: Record<FolderKey, string>;
	/** Stage 4 feature. Stored only; has no visible effect in version 1. */
	trackTime: boolean;
	padding: PaddingMode;
	/** Set once the first-run "set up this story?" notice has been shown. */
	setupPromptShown: boolean;
	/** Where dots were dragged in the relationship graph, by character key (note path). */
	graphPositions: Record<string, { x: number; y: number }>;
	/** Suggest naming a relationship once two characters are both there in this many scenes. */
	suggestAfterScenes: number;
	/** Suggestions the writer said "Don't ask" to (see suggestionId). */
	dismissedSuggestions: string[];
	/** Title of the compiled manuscript. Empty = the vault's name. */
	storyTitle: string;
	/** Plotline board zoom, 1 = normal size. */
	boardZoom: number;
	/** Path of the plotline note chosen as the main plotline on the board. Empty = the one with the most scenes. */
	mainPlotline: string;
}

export const DEFAULT_SETTINGS: StoryLoomSettings = {
	folders: {
		chapters: "Chapters",
		characters: "Characters",
		places: "Places",
		factions: "Factions",
		lore: "Lore",
		plotlines: "Plotlines",
		manuscript: "Manuscript",
	},
	trackTime: false,
	padding: "auto",
	setupPromptShown: false,
	graphPositions: {},
	suggestAfterScenes: 3,
	dismissedSuggestions: [],
	storyTitle: "",
	boardZoom: 1,
	mainPlotline: "",
};

/** Labels and help text shown in the settings tab, in display order. */
const FOLDER_LABELS: { key: FolderKey; name: string; desc: string }[] = [
	{ key: "chapters", name: "Chapters", desc: "Where your chapter notes live." },
	{ key: "plotlines", name: "Plotlines", desc: "One note per plotline (storyline)." },
	{ key: "characters", name: "Characters", desc: "One note per character." },
	{ key: "places", name: "Places", desc: "Cities, rooms, planets: anywhere scenes happen." },
	{ key: "factions", name: "Factions", desc: "Groups, families, guilds, armies." },
	{ key: "lore", name: "Lore", desc: "Magic systems, history, objects, anything else." },
	{ key: "manuscript", name: "Manuscript", desc: "Where Compile manuscript saves the book." },
];

/** Turn whatever the user typed into a clean vault-relative folder path. */
export function cleanFolderPath(input: string, fallback: string): string {
	const trimmed = input.trim().replace(/^[\\/]+|[\\/]+$/g, "");
	return trimmed === "" ? fallback : normalizePath(trimmed);
}

export class StoryLoomSettingTab extends PluginSettingTab {
	constructor(app: App, private plugin: StoryLoomPlugin) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		// --- Setup ---------------------------------------------------------
		new Setting(containerEl)
			.setName("Set up this story")
			.setDesc(
				"Creates any missing story folders. Never changes notes you already have."
			)
			.addButton((btn) =>
				btn
					.setButtonText("Set up")
					.setCta()
					.onClick(() => this.plugin.runSetup())
			);

		// --- Folders -------------------------------------------------------
		new Setting(containerEl).setName("Folders").setHeading();

		for (const { key, name, desc } of FOLDER_LABELS) {
			new Setting(containerEl)
				.setName(name)
				.setDesc(desc)
				.addText((text) =>
					text
						.setPlaceholder(DEFAULT_SETTINGS.folders[key])
						.setValue(this.plugin.settings.folders[key])
						.onChange(async (value) => {
							this.plugin.settings.folders[key] = cleanFolderPath(
								value,
								DEFAULT_SETTINGS.folders[key]
							);
							await this.plugin.saveSettings();
						})
				);
		}

		// --- Chapters ------------------------------------------------------
		new Setting(containerEl).setName("Chapter files").setHeading();

		new Setting(containerEl)
			.setName("Number padding")
			.setDesc(
				'How many digits chapter numbers get in file names, e.g. "07 The Market". Automatic uses 2 digits, and grows to 3 once you pass chapter 99.'
			)
			.addDropdown((dd) =>
				dd
					.addOption("auto", "Automatic (recommended)")
					.addOption("2", "At least 2 digits (07)")
					.addOption("3", "At least 3 digits (007)")
					.addOption("4", "At least 4 digits (0007)")
					.setValue(String(this.plugin.settings.padding))
					.onChange(async (value) => {
						this.plugin.settings.padding =
							value === "auto" ? "auto" : (Number(value) as 2 | 3 | 4);
						await this.plugin.saveSettings();
					})
			);

		// --- Manuscript ----------------------------------------------------
		new Setting(containerEl).setName("Manuscript").setHeading();

		new Setting(containerEl)
			.setName("Story title")
			.setDesc("Used to name the compiled manuscript. Leave empty to use this vault's name.")
			.addText((text) =>
				text
					.setPlaceholder(this.app.vault.getName())
					.setValue(this.plugin.settings.storyTitle)
					.onChange(async (value) => {
						this.plugin.settings.storyTitle = value.trim();
						await this.plugin.saveSettings();
					})
			);

		// --- Relationship graph -------------------------------------------
		new Setting(containerEl).setName("Relationship graph").setHeading();

		new Setting(containerEl)
			.setName("Suggest naming a relationship after")
			.setDesc(
				"The graph suggests naming a relationship when two characters are both there (POV or cast) in at least this many scenes, and have no family tie or relationship yet."
			)
			.addText((text) => {
				text.inputEl.type = "number";
				text.inputEl.min = "1";
				text.inputEl.addClass("story-loom-number-input");
				text.setValue(String(this.plugin.settings.suggestAfterScenes)).onChange(async (value) => {
					const n = parseInt(value, 10);
					if (!Number.isInteger(n) || n < 1) return;
					this.plugin.settings.suggestAfterScenes = n;
					await this.plugin.saveSettings();
				});
			})
			.then((s) => s.controlEl.createSpan({ cls: "story-loom-setting-unit", text: "scenes" }));

		const dismissed = this.plugin.settings.dismissedSuggestions.length;
		new Setting(containerEl)
			.setName("Dismissed suggestions")
			.setDesc(
				dismissed
					? `You've said "Don't ask" to ${dismissed} ${dismissed === 1 ? "pair" : "pairs"}. Bring them back to see them again.`
					: "None. Pairs you dismiss in the graph are listed here."
			)
			.addButton((btn) =>
				btn
					.setButtonText("Bring back")
					.setDisabled(dismissed === 0)
					.onClick(async () => {
						this.plugin.settings.dismissedSuggestions = [];
						await this.plugin.saveSettings();
						this.display();
					})
			);

		// --- Time ----------------------------------------------------------
		new Setting(containerEl).setName("Time").setHeading();

		new Setting(containerEl)
			.setName("Track in-world time")
			.setDesc(
				"Adds calendars, dates and a timeline. Coming in a later version; turning this on does nothing yet."
			)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.trackTime).onChange(async (value) => {
					this.plugin.settings.trackTime = value;
					await this.plugin.saveSettings();
				})
			);
	}
}
