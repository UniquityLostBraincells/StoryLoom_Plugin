import { App, Setting, setIcon } from "obsidian";
import { ListSuggest } from "./suggest";

/**
 * One character name box plus an "Add" button for more. Used for "Point of view"
 * (behind an on/off switch) and "Cast" (always shown). Can also offer to create
 * character notes for names that don't have one yet.
 */
export class CharacterListField {
	private enabled = false;
	private inputs: HTMLInputElement[] = [];
	private listEl: HTMLElement;
	private newSetting: Setting;
	/** Whether to make character notes for names that don't have one yet. */
	createNew = true;

	/** @param isKnown true if a name already has a character note (or is a [[link]]). */
	constructor(
		private app: App,
		parent: HTMLElement,
		private characters: string[],
		private isKnown: (name: string) => boolean,
		label: string,
		addText: string,
		withSwitch: boolean
	) {
		const heading = new Setting(parent).setName(label);
		if (withSwitch) {
			heading.addToggle((t) =>
				t.setValue(false).onChange((on) => {
					this.enabled = on;
					this.listEl.toggle(on);
					if (on && this.inputs.length === 0) this.addRow(true);
					this.refreshNew();
				})
			);
		} else {
			heading.setClass("story-loom-list-heading");
		}

		this.listEl = parent.createDiv({ cls: "story-loom-pov-list" });
		if (withSwitch) this.listEl.hide();
		else this.enabled = true;

		const add = this.listEl.createEl("button", { cls: "story-loom-add-pov" });
		setIcon(add.createSpan(), "plus");
		add.createSpan({ text: addText });
		add.addEventListener("click", (e) => {
			e.preventDefault();
			this.addRow(true);
		});

		this.newSetting = new Setting(parent).setClass("story-loom-indent").addToggle((t) =>
			t.setValue(this.createNew).onChange((v) => (this.createNew = v))
		);
		if (!withSwitch) this.addRow(false);
		this.refreshNew();
	}

	/** Names typed that have no character note yet. */
	get newNames(): string[] {
		return this.values.filter((n) => !this.isKnown(n));
	}

	private refreshNew(): void {
		const names = this.newNames;
		this.newSetting.settingEl.toggle(names.length > 0);
		this.newSetting.setName(
			`Also create ${names.length === 1 ? "a character note" : "character notes"} for ${names.map((n) => `"${n}"`).join(", ")}`
		);
	}

	private addRow(focus: boolean): void {
		const addBtn = this.listEl.lastElementChild!;
		const row = createDiv({ cls: "story-loom-pov-row" });
		this.listEl.insertBefore(row, addBtn);

		const input = row.createEl("input", { type: "text" });
		input.placeholder = this.characters[this.inputs.length] ?? this.characters[0] ?? "Mira";
		input.addEventListener("input", () => this.refreshNew());
		new ListSuggest(this.app, input, () => this.characters);
		this.inputs.push(input);

		const remove = row.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Remove" } });
		setIcon(remove, "x");
		remove.addEventListener("click", (e) => {
			e.preventDefault();
			this.inputs = this.inputs.filter((i) => i !== input);
			row.remove();
			if (this.inputs.length === 0) this.addRow(true);
			this.refreshNew();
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
