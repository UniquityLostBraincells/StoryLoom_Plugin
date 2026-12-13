import { App, Editor, Modal, Notice, Setting, TextComponent } from "obsidian";
import type { StoryIndex } from "../model/index";
import { sceneBreakInsertion, sceneBreakLine, summaryCallout } from "../model/format";
import { resolveCharacters, toFieldValue } from "../ops/chapters";
import type { StoryLoomSettings } from "../settings";
import { CharacterListField, summaryField } from "./fields";
import { ListSuggest } from "./suggest";

/**
 * "Story Loom: Insert scene break": asks for the optional scene fields,
 * then inserts `%% scene | ... %%` at the cursor. Only adds text.
 */
export class SceneBreakModal extends Modal {
	private values = { title: "", plotline: "", where: "", summary: "" };
	private pov!: CharacterListField;
	private cast!: CharacterListField;

	constructor(
		app: App,
		private editor: Editor,
		private settings: StoryLoomSettings,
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
			text: "Everything is optional. Empty fields keep the chapter's own value.",
		});

		const snap = this.index.snapshot;
		const plotlines = snap.plotlines.map((p) => p.name);
		const characters = snap.entities.filter((e) => e.type === "character").map((e) => e.name);
		const places = snap.entities.filter((e) => e.type === "place").map((e) => e.name);

		let first!: TextComponent;
		const field = (key: "title" | "plotline" | "where", name: string, items: string[]) => {
			new Setting(contentEl).setName(name).addText((text) => {
				first ??= text;
				text.onChange((v) => (this.values[key] = v));
				if (items.length) new ListSuggest(this.app, text.inputEl, () => items);
			});
		};
		field("title", "Scene title", []);
		field("plotline", "Plotline", plotlines);
		const isKnown = (n: string) => /^\[\[.*\]\]$/.test(n.trim()) || this.index.findEntity(n, "character") !== null;
		this.pov = new CharacterListField(this.app, contentEl, characters, isKnown, "Point of view", "Add POV", true);
		this.cast = new CharacterListField(this.app, contentEl, characters, isKnown, "Cast", "Add character", false);
		field("where", "Where", places);
		summaryField(contentEl, (v) => (this.values.summary = v));

		new Setting(contentEl)
			.addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((b) => b.setButtonText("Insert").setCta().onClick(() => void this.insert()));

		this.scope.register([], "Enter", (evt) => {
			if (evt.isComposing || evt.target instanceof HTMLTextAreaElement) return;
			evt.preventDefault();
			void this.insert();
		});

		window.setTimeout(() => first?.inputEl.focus(), 0);
	}

	private busy = false;

	private async insert(): Promise<void> {
		if (this.busy) return;
		this.busy = true;
		const v = this.values;
		const resolve = async (field: CharacterListField): Promise<string[]> => {
			try {
				const r = await resolveCharacters(this.app, this.settings, this.index, field.values, field.createNew);
				if (r.created.length) new Notice(`Created character ${r.created.map((f) => `"${f.basename}"`).join(", ")}.`);
				return r.values;
			} catch (e) {
				console.error("Story Loom: couldn't create character note", e);
				return field.values.map((p) => toFieldValue(this.index, p, "character"));
			}
		};
		const povValues = await resolve(this.pov);
		const castValues = await resolve(this.cast);
		const plotlineTyped = v.plotline.trim();
		const plotline = plotlineTyped ? this.index.findPlotline(plotlineTyped)?.name ?? plotlineTyped : "";
		const breakLine = sceneBreakLine({
			plotline,
			pov: povValues,
			cast: castValues,
			where: toFieldValue(this.index, v.where, "place"),
			title: v.title.trim(),
		});
		// The summary goes in its own block right under the break line.
		const callout = summaryCallout(v.summary);
		const line = callout ? `${breakLine}\n\n${callout}` : breakLine;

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
