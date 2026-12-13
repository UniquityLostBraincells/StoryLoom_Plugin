/**
 * "Name this relationship": asks for a label and saves it as
 * `relationships: ["<label>: [[Other]]"]` in one character's note, via
 * processFrontMatter (only the properties change, never the note's text).
 * The other character's note is left alone; the plugin works out their side.
 */

import { App, Modal, Notice, Setting, TFile } from "obsidian";
import { SUGGESTED_LABELS, addRelationship, cleanLabel, type Suggestion } from "../model/suggestions";
import type { PairMember } from "../model/types";
import { ListSuggest } from "./suggest";

export class NameRelationshipModal extends Modal {
	/** The note the relationship is saved in. */
	private owner: PairMember;
	/** The person the label describes: "<other> is <owner>'s <label>". */
	private other: PairMember;
	private label = "";
	private busy = false;

	constructor(
		app: App,
		suggestion: Suggestion,
		private onSaved: () => void
	) {
		super(app);
		// Save in a note that exists; prefer the first name.
		[this.owner, this.other] = suggestion.a.path ? [suggestion.a, suggestion.b] : [suggestion.b, suggestion.a];
	}

	onOpen(): void {
		this.modalEl.addClass("story-loom-modal");
		this.titleEl.setText(`Name this relationship`);
		this.draw();
	}

	private draw(): void {
		const { contentEl } = this;
		contentEl.empty();

		const sentence = contentEl.createDiv({ cls: "story-loom-name-sentence" });
		const preview = () => {
			sentence.empty();
			sentence.createSpan({ text: `${this.other.name} is ${this.owner.name}'s ` });
			sentence.createEl("strong", { text: cleanLabel(this.label) || "…" });
		};
		preview();

		let input!: HTMLInputElement;
		new Setting(contentEl)
			.setName("Relationship")
			.setDesc("Pick one or type your own, like “old friend” or “sworn enemy”.")
			.addText((text) => {
				input = text.inputEl;
				text.setPlaceholder("friend").setValue(this.label).onChange((v) => {
					this.label = v;
					preview();
				});
				new ListSuggest(this.app, text.inputEl, () => SUGGESTED_LABELS);
			});

		// Which way round, for labels like mentor/student. Only if both have notes.
		if (this.other.path !== null) {
			new Setting(contentEl)
				.setName("Other way round")
				.setDesc(`Saved in ${this.owner.name}'s note. ${this.other.name}'s note is left as it is.`)
				.addButton((b) =>
					b.setButtonText(`${this.owner.name} is ${this.other.name}'s…`).onClick(() => {
						[this.owner, this.other] = [this.other, this.owner];
						this.draw();
					})
				);
		} else {
			contentEl.createDiv({
				cls: "story-loom-hint",
				text: `Saved in ${this.owner.name}'s note (${this.other.name} has no note yet).`,
			});
		}

		new Setting(contentEl)
			.addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((b) => b.setButtonText("Save").setCta().onClick(() => void this.save()));

		input.addEventListener("keydown", (evt) => {
			if (evt.key === "Enter" && !evt.isComposing) {
				evt.preventDefault();
				void this.save();
			}
		});
		window.setTimeout(() => input.focus(), 0);
	}

	private async save(): Promise<void> {
		if (this.busy) return;
		const label = cleanLabel(this.label);
		if (label === "") {
			new Notice("Type a name for the relationship first, like “friend”.");
			return;
		}
		const file = this.owner.path ? this.app.vault.getAbstractFileByPath(this.owner.path) : null;
		if (!(file instanceof TFile)) {
			new Notice(`Couldn't find ${this.owner.name}'s note.`);
			return;
		}
		this.busy = true;
		try {
			await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
				fm.relationships = addRelationship(fm.relationships, label, this.other.name);
			});
			new Notice(`Saved: ${this.other.name} is ${this.owner.name}'s ${label}.`);
			this.onSaved();
			this.close();
		} catch (e) {
			console.error("Story Loom: couldn't save relationship", e);
			new Notice("Couldn't save the relationship.");
		} finally {
			this.busy = false;
		}
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
