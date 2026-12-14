import { App, Modal, Notice, Setting, TextComponent, ToggleComponent } from "obsidian";
import type { StoryIndex } from "../model/index";
import { nextChapterNumber } from "../model/format";
import { createChapter, createPlotlineNote, resolveCharacters } from "../ops/chapters";
import type { StoryLoomSettings } from "../settings";
import { CharacterListField, summaryField } from "./fields";
import { ListSuggest } from "./suggest";

/** "Story Loom: New chapter": asks for number, title, plotline, POV and summary, then creates the note. */
export class NewChapterModal extends Modal {
	private number = 1;
	private title = "";
	private plotline = "";
	private summary = "";
	private createPlotline = true;
	private interlude = false;
	private busy = false;
	private pov!: CharacterListField;
	private cast!: CharacterListField;

	constructor(
		app: App,
		private settings: StoryLoomSettings,
		private index: StoryIndex
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		this.modalEl.addClass("story-loom-modal");
		this.titleEl.setText("New chapter");

		// --- Chapter number (defaults to the next one, editable for writing ahead) ---
		this.number = nextChapterNumber(this.index.snapshot.chapters.map((c) => c.number));
		const numberNote = createDiv({ cls: "story-loom-warning" });
		new Setting(contentEl).setName("Chapter number").addText((text) => {
			text.inputEl.type = "number";
			text.inputEl.min = "1";
			text.inputEl.addClass("story-loom-number-input");
			text.setValue(String(this.number)).onChange((v) => {
				this.number = /^\s*\d+\s*$/.test(v) ? parseInt(v, 10) : NaN;
				const taken = this.index.snapshot.chapters.find((c) => c.number === this.number);
				numberNote.setText(taken ? `Chapter ${this.number} already exists ("${taken.title}").` : "");
			});
		});
		contentEl.appendChild(numberNote);

		// --- Title (required) ---
		let titleInput!: TextComponent;
		const titleError = createDiv({ cls: "story-loom-error" });
		new Setting(contentEl).setName("Title").addText((text) => {
			titleInput = text;
			text.setPlaceholder("The Market").onChange((v) => {
				this.title = v;
				titleError.setText("");
			});
		});
		contentEl.appendChild(titleError);

		// --- Interlude (a chapter readers don't see numbered) ---
		new Setting(contentEl)
			.setName("Interlude")
			.setDesc('Shown as "Interlude: Title". It keeps its place in the order, but chapter numbers in the compiled book skip it.')
			.addToggle((t) => t.setValue(this.interlude).onChange((v) => (this.interlude = v)));

		// --- Plotline (optional, suggests existing, accepts new) ---
		const plotlineNames = this.index.snapshot.plotlines.map((p) => p.name);
		let newPlotlineSetting!: Setting;
		let newPlotlineToggle!: ToggleComponent;
		new Setting(contentEl).setName("Plotline").addText((text) => {
			text.setPlaceholder(plotlineNames[0] ?? "The Rebellion").onChange((v) => {
				this.plotline = v;
				updateNewPlotline();
			});
			new ListSuggest(this.app, text.inputEl, () => plotlineNames);
		});

		newPlotlineSetting = new Setting(contentEl).setClass("story-loom-indent").addToggle((t) => {
			newPlotlineToggle = t;
			t.setValue(this.createPlotline).onChange((v) => (this.createPlotline = v));
		});
		const updateNewPlotline = () => {
			const typed = this.plotline.trim();
			const isNew = typed !== "" && !this.index.findPlotline(typed);
			newPlotlineSetting.settingEl.toggle(isNew);
			newPlotlineSetting.setName(`Also create a plotline note for "${typed}"`);
			newPlotlineToggle.setValue(this.createPlotline);
		};
		updateNewPlotline();

		// --- POV (switch, then one or more names) ---
		const characters = this.index.snapshot.entities.filter((e) => e.type === "character").map((e) => e.name);
		const isKnown = (n: string) => /^\[\[.*\]\]$/.test(n.trim()) || this.index.findEntity(n, "character") !== null;
		this.pov = new CharacterListField(this.app, contentEl, characters, isKnown, "Point of view", "Add POV", true);
		this.cast = new CharacterListField(this.app, contentEl, characters, isKnown, "Cast", "Add character", false);

		// --- Summary of the opening scene (optional) ---
		summaryField(contentEl, (v) => (this.summary = v));

		// --- Buttons ---
		new Setting(contentEl)
			.addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((b) =>
				b
					.setButtonText("Create chapter")
					.setCta()
					.onClick(() => void this.submit(titleError))
			);

		// Enter creates the chapter, except in the summary box, where it's a normal key.
		// (When a suggestion list is open, it handles Enter itself first.)
		this.scope.register([], "Enter", (evt) => {
			if (evt.isComposing || evt.target instanceof HTMLTextAreaElement) return;
			evt.preventDefault();
			void this.submit(titleError);
		});

		window.setTimeout(() => titleInput.inputEl.focus(), 0);
	}

	private async submit(titleError: HTMLElement): Promise<void> {
		if (this.busy) return;
		if (!Number.isInteger(this.number) || this.number < 1) {
			titleError.setText("The chapter number must be a whole number, 1 or more.");
			return;
		}
		if (this.title.trim() === "") {
			titleError.setText("Give the chapter a title. You can change it later.");
			return;
		}
		this.busy = true;
		try {
			// New POV characters get their notes first, so the chapter can link to them.
			const povs = await resolveCharacters(this.app, this.settings, this.index, this.pov.values, this.pov.createNew);
			const cast = await resolveCharacters(this.app, this.settings, this.index, this.cast.values, this.cast.createNew);
			const made = [...povs.created, ...cast.created].map((f) => `"${f.basename}"`);
			if (made.length) new Notice(`Created character ${made.join(", ")}.`);

			const file = await createChapter(this.app, this.settings, this.index, {
				number: this.number,
				title: this.title,
				plotline: this.plotline,
				pov: povs.values,
				cast: cast.values,
				summary: this.summary,
				interlude: this.interlude,
			});

			const typed = this.plotline.trim();
			if (typed && this.createPlotline && !this.index.findPlotline(typed)) {
				const note = await createPlotlineNote(this.app, this.settings, this.index, typed);
				if (note) new Notice(`Created plotline note "${note.basename}".`);
			}

			this.close();
			await this.app.workspace.getLeaf(false).openFile(file);
		} catch (e) {
			titleError.setText(e instanceof Error ? e.message : String(e));
			console.error("Story Loom: couldn't create chapter", e);
		} finally {
			this.busy = false;
		}
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
