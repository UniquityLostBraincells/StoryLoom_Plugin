import { App, Editor, Modal, Setting, TextComponent } from "obsidian";
import type { StoryIndex } from "../model/index";
import { sceneBreakInsertion, sceneBreakLine } from "../model/format";
import { toFieldValue } from "../ops/chapters";
import { ListSuggest } from "./suggest";

/**
 * "Story Loom: Insert scene break": asks for the optional scene fields,
 * then inserts `%% scene | ... %%` at the cursor. Only adds text.
 */
export class SceneBreakModal extends Modal {
	private values = { plotline: "", pov: "", where: "", title: "" };

	constructor(
		app: App,
		private editor: Editor,
		private index: StoryIndex
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		this.modalEl.addClass("story-loom-modal");
		this.titleEl.setText("Insert scene break");

		contentEl.createEl("p", {
			cls: "story-loom-muted",
			text: "Everything is optional. Leave a field empty to keep the chapter's own value.",
		});

		const snap = this.index.snapshot;
		const plotlines = snap.plotlines.map((p) => p.name);
		const characters = snap.entities.filter((e) => e.type === "character").map((e) => e.name);
		const places = snap.entities.filter((e) => e.type === "place").map((e) => e.name);

		let first!: TextComponent;
		const field = (key: keyof typeof this.values, name: string, desc: string, items: string[]) => {
			new Setting(contentEl)
				.setName(name)
				.setDesc(desc)
				.addText((text) => {
					first ??= text;
					text.onChange((v) => (this.values[key] = v));
					if (items.length) new ListSuggest(this.app, text.inputEl, () => items);
				});
		};
		field("plotline", "Plotline", "If this scene follows a different plotline.", plotlines);
		field("pov", "Point of view", "If someone else is telling this scene.", characters);
		field("where", "Where", "Where the scene happens.", places);
		field("title", "Scene title", "A short name for the board.", []);

		new Setting(contentEl)
			.addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((b) => b.setButtonText("Insert").setCta().onClick(() => this.insert()));

		this.scope.register([], "Enter", (evt) => {
			if (evt.isComposing) return;
			evt.preventDefault();
			this.insert();
		});

		window.setTimeout(() => first?.inputEl.focus(), 0);
	}

	private insert(): void {
		const v = this.values;
		const plotlineTyped = v.plotline.trim();
		const plotline = plotlineTyped ? this.index.findPlotline(plotlineTyped)?.name ?? plotlineTyped : "";
		const line = sceneBreakLine({
			plotline,
			pov: toFieldValue(this.index, v.pov, "character"),
			where: toFieldValue(this.index, v.where, "place"),
			title: v.title.trim(),
		});

		const editor = this.editor;
		const cursor = editor.getCursor();
		const text = editor.getLine(cursor.line);
		const insertion = sceneBreakInsertion(line, {
			before: text.slice(0, cursor.ch),
			after: text.slice(cursor.ch),
			prevLine: cursor.line > 0 ? editor.getLine(cursor.line - 1) : null,
			nextLine: cursor.line < editor.lastLine() ? editor.getLine(cursor.line + 1) : null,
		});

		editor.replaceRange(insertion, cursor);
		const end = editor.offsetToPos(editor.posToOffset(cursor) + insertion.length);
		editor.setCursor(end);
		this.close();
		editor.focus();
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
