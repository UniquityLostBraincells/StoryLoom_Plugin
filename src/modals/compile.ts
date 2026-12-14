import { App, Modal, Notice, Setting } from "obsidian";
import type StoryLoomPlugin from "../main";
import { COMPILE_SCOPES, type CompileScope } from "../model/compile";
import { formatWordCount } from "../model/wordCount";
import { chaptersInScope, manuscriptPath, writeManuscript } from "../ops/compile";

/**
 * "Compile manuscript": pick which chapters, then save them as one file.
 * If the manuscript already exists, offers Save as a new copy or Replace.
 */
export class CompileModal extends Modal {
	private chosen: CompileScope = "all";
	private busy = false;
	private infoEl!: HTMLElement;
	private buttonsEl!: HTMLElement;
	private errorEl!: HTMLElement;

	constructor(app: App, private plugin: StoryLoomPlugin) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		this.modalEl.addClass("story-loom-modal");
		this.titleEl.setText("Compile manuscript");

		contentEl.createEl("p", {
			cls: "story-loom-muted",
			text: "Puts your chapters together in reading order as one clean note, without properties, scene breaks, comments, summaries or links. Your chapters aren't changed.",
		});

		new Setting(contentEl).setName("Which chapters").addDropdown((dd) => {
			for (const { value, label } of COMPILE_SCOPES) {
				const n = chaptersInScope(this.plugin.index, value).length;
				dd.addOption(value, `${label} (${n})`);
			}
			dd.setValue(this.chosen).onChange((v) => {
				this.chosen = v as CompileScope;
				this.refresh();
			});
		});

		this.infoEl = contentEl.createDiv({ cls: "story-loom-compile-info" });
		this.errorEl = contentEl.createDiv({ cls: "story-loom-error" });
		this.buttonsEl = contentEl.createDiv();
		this.refresh();
	}

	/** Update the summary line and buttons for the current choice. */
	private refresh(): void {
		const { app, plugin } = this;
		const chapters = chaptersInScope(plugin.index, this.chosen);
		const path = manuscriptPath(app, plugin.settings);
		const exists = app.vault.getAbstractFileByPath(path) !== null;

		this.infoEl.empty();
		this.errorEl.empty();
		if (chapters.length === 0) {
			this.errorEl.setText("No chapters match. Pick a different option above.");
		} else {
			const words = chapters.reduce((n, c) => n + c.words, 0);
			this.infoEl.createDiv({
				text: `${chapters.length} ${chapters.length === 1 ? "chapter" : "chapters"}, about ${formatWordCount(words)}.`,
			});
		}
		this.infoEl.createDiv({
			cls: "story-loom-muted",
			text: exists
				? `"${path}" already exists. Save a new copy beside it, or replace it?`
				: `Saved as "${path}". You can change the story title in Story Loom's settings.`,
		});

		this.buttonsEl.empty();
		const s = new Setting(this.buttonsEl).addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()));
		const disabled = chapters.length === 0;
		if (exists) {
			s.addButton((b) => b.setButtonText("Replace").setWarning().setDisabled(disabled).onClick(() => void this.run("replace")));
			s.addButton((b) => b.setButtonText("Save as a new copy").setCta().setDisabled(disabled).onClick(() => void this.run("copy")));
		} else {
			s.addButton((b) => b.setButtonText("Compile").setCta().setDisabled(disabled).onClick(() => void this.run("copy")));
		}
	}

	private async run(mode: "replace" | "copy"): Promise<void> {
		if (this.busy) return;
		this.busy = true;
		try {
			const r = await writeManuscript(this.app, this.plugin.settings, this.plugin.index, this.chosen, mode);
			new Notice(`Compiled ${r.chapters} ${r.chapters === 1 ? "chapter" : "chapters"} (${formatWordCount(r.words)}) into "${r.path}".`);
			this.close();
			await this.app.workspace.getLeaf("tab").openFile(r.file);
		} catch (e) {
			console.error("Story Loom: compile failed", e);
			this.errorEl.setText(`Couldn't compile. ${e instanceof Error ? e.message : String(e)}`);
		} finally {
			this.busy = false;
		}
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
