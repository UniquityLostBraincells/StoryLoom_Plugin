import { App, Modal, Notice, Setting, TextComponent, ToggleComponent } from "obsidian";
import type { StoryIndex } from "../model/index";
import { nextChapterNumber } from "../model/format";
import { createChapter, createPlotlineNote } from "../ops/chapters";
import type { StoryLoomSettings } from "../settings";
import { ListSuggest } from "./suggest";

/** "Story Loom: New chapter": asks for title, plotline and POV, then creates the note. */
export class NewChapterModal extends Modal {
	private title = "";
	private plotline = "";
	private pov = "";
	private createPlotline = true;
	private busy = false;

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

		const next = nextChapterNumber(this.index.snapshot.chapters.map((c) => c.number));
		contentEl.createEl("p", {
			cls: "story-loom-muted",
			text: `This will be chapter ${next}.`,
		});

		// --- Title (required) ---
		let titleInput!: TextComponent;
		const titleError = createDiv({ cls: "story-loom-error" });
		new Setting(contentEl)
			.setName("Title")
			.addText((text) => {
				titleInput = text;
				text.setPlaceholder("The Market").onChange((v) => {
					this.title = v;
					titleError.setText("");
				});
			});
		contentEl.appendChild(titleError);

		// --- Plotline (optional, suggests existing, accepts new) ---
		const plotlineNames = this.index.snapshot.plotlines.map((p) => p.name);
		let newPlotlineSetting!: Setting;
		let newPlotlineToggle!: ToggleComponent;
		new Setting(contentEl)
			.setName("Plotline")
			.setDesc(plotlineNames.length ? "Pick one or type a new name." : "Type a name. You can leave this empty.")
			.addText((text) => {
				text.setPlaceholder(plotlineNames[0] ?? "The Rebellion").onChange((v) => {
					this.plotline = v;
					updateNewPlotline();
				});
				new ListSuggest(this.app, text.inputEl, () => plotlineNames);
			});

		newPlotlineSetting = new Setting(contentEl)
			.setClass("story-loom-indent")
			.addToggle((t) => {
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

		// --- POV (optional, suggests characters) ---
		const characters = this.index.snapshot.entities.filter((e) => e.type === "character").map((e) => e.name);
		new Setting(contentEl)
			.setName("Point of view")
			.setDesc("Whose eyes we see this chapter through. Optional.")
			.addText((text) => {
				text.setPlaceholder(characters[0] ?? "Mira").onChange((v) => (this.pov = v));
				new ListSuggest(this.app, text.inputEl, () => characters);
			});

		// --- Buttons ---
		new Setting(contentEl)
			.addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((b) =>
				b
					.setButtonText("Create chapter")
					.setCta()
					.onClick(() => void this.submit(titleError))
			);

		// Enter in any field creates the chapter. (When a suggestion list is open,
		// it handles Enter itself first and picks the suggestion.)
		this.scope.register([], "Enter", (evt) => {
			if (evt.isComposing) return;
			evt.preventDefault();
			void this.submit(titleError);
		});

		window.setTimeout(() => titleInput.inputEl.focus(), 0);
	}

	private async submit(titleError: HTMLElement): Promise<void> {
		if (this.busy) return;
		if (this.title.trim() === "") {
			titleError.setText("Give the chapter a title. You can change it later.");
			return;
		}
		this.busy = true;
		try {
			const file = await createChapter(this.app, this.settings, this.index, {
				title: this.title,
				plotline: this.plotline,
				pov: this.pov,
			});

			const typed = this.plotline.trim();
			if (typed && this.createPlotline && !this.index.findPlotline(typed)) {
				const note = await createPlotlineNote(this.app, this.settings, typed);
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
