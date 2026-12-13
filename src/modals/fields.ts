import { App, Setting, setIcon } from "obsidian";
import { ListSuggest } from "./suggest";

/**
 * "Point of view" switch. When it's on, shows one name box plus an
 * "Add POV" button for stories told by more than one character.
 */
export class PovField {
	private enabled = false;
	private inputs: HTMLInputElement[] = [];
	private listEl: HTMLElement;

	constructor(
		private app: App,
		parent: HTMLElement,
		private characters: string[],
		label = "Point of view"
	) {
		new Setting(parent).setName(label).addToggle((t) =>
			t.setValue(false).onChange((on) => {
				this.enabled = on;
				this.listEl.toggle(on);
				if (on && this.inputs.length === 0) this.addRow(true);
			})
		);

		this.listEl = parent.createDiv({ cls: "story-loom-pov-list" });
		this.listEl.hide();

		const add = this.listEl.createEl("button", { cls: "story-loom-add-pov" });
		setIcon(add.createSpan(), "plus");
		add.createSpan({ text: "Add POV" });
		add.addEventListener("click", (e) => {
			e.preventDefault();
			this.addRow(true);
		});
	}

	private addRow(focus: boolean): void {
		const addBtn = this.listEl.lastElementChild!;
		const row = createDiv({ cls: "story-loom-pov-row" });
		this.listEl.insertBefore(row, addBtn);

		const input = row.createEl("input", { type: "text" });
		input.placeholder = this.characters[this.inputs.length] ?? this.characters[0] ?? "Mira";
		new ListSuggest(this.app, input, () => this.characters);
		this.inputs.push(input);

		const remove = row.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Remove" } });
		setIcon(remove, "x");
		remove.addEventListener("click", (e) => {
			e.preventDefault();
			this.inputs = this.inputs.filter((i) => i !== input);
			row.remove();
			if (this.inputs.length === 0) this.addRow(true);
		});

		if (focus) window.setTimeout(() => input.focus(), 0);
	}

	/** The names typed, in order, without blanks or repeats. Empty if the switch is off. */
	get values(): string[] {
		if (!this.enabled) return [];
		const seen = new Set<string>();
		const out: string[] = [];
		for (const input of this.inputs) {
			const v = input.value.trim();
			if (v === "" || seen.has(v.toLowerCase())) continue;
			seen.add(v.toLowerCase());
			out.push(v);
		}
		return out;
	}
}

/** A small multi-line box for a scene summary. */
export function summaryField(parent: HTMLElement, onChange: (v: string) => void): void {
	const setting = new Setting(parent).setName("Summary").setClass("story-loom-summary");
	setting.addTextArea((ta) => {
		ta.setPlaceholder("What happens in this scene?").onChange(onChange);
		ta.inputEl.rows = 3;
	});
}
