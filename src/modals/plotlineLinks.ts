import { App, Modal, Notice, Setting } from "obsidian";
import type StoryLoomPlugin from "../main";
import { normalizeKey } from "../model/parser";
import { linkPlotlines } from "../ops/plotlines";
import { CharacterListField } from "./fields";
import { ListSuggest } from "./suggest";

/**
 * "Merge plotlines": pick the plotlines that come together, and the plotline
 * they become (an existing one or a new name). Sets `continues_from` on it.
 */
export class MergePlotlinesModal extends Modal {
	private picked = new Set<string>();
	private into = "";
	private errorEl!: HTMLElement;

	constructor(
		app: App,
		private plugin: StoryLoomPlugin,
		preselect?: string
	) {
		super(app);
		if (preselect) this.picked.add(preselect);
	}

	onOpen(): void {
		const { contentEl } = this;
		this.modalEl.addClass("story-loom-modal");
		this.titleEl.setText("Merge plotlines");
		const names = this.plugin.index.snapshot.plotlines.map((p) => p.name);

		contentEl.createEl("p", {
			cls: "story-loom-muted",
			text: "The plotlines you pick end, and continue as one. Your scenes stay where they are.",
		});

		if (names.length === 0) {
			contentEl.createEl("p", { text: "You don't have any plotline notes yet." });
			return;
		}

		new Setting(contentEl).setName("Merge these").setHeading();
		for (const name of names) {
			new Setting(contentEl).setName(name).setClass("story-loom-compact").addToggle((t) =>
				t.setValue(this.picked.has(name)).onChange((on) => {
					if (on) this.picked.add(name);
					else this.picked.delete(name);
				})
			);
		}

		new Setting(contentEl).setName("Into").addText((text) => {
			text.setPlaceholder("The War").onChange((v) => (this.into = v));
			new ListSuggest(this.app, text.inputEl, () => names);
		});
		this.errorEl = contentEl.createDiv({ cls: "story-loom-error" });

		new Setting(contentEl)
			.addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((b) => b.setButtonText("Merge").setCta().onClick(() => void this.submit()));
	}

	private async submit(): Promise<void> {
		const into = this.into.trim();
		const parents = [...this.picked].filter((p) => normalizeKey(p) !== normalizeKey(into));
		if (parents.length === 0) return void this.errorEl.setText("Pick at least one plotline to merge.");
		if (into === "") return void this.errorEl.setText("Type the plotline they become. It can be a new name.");
		try {
			await linkPlotlines(this.app, this.plugin.settings, this.plugin.index, parents, into);
			new Notice(`${parents.map((p) => `"${p}"`).join(" and ")} now continue as "${into}".`);
			this.close();
		} catch (e) {
			console.error("Story Loom: merge failed", e);
			this.errorEl.setText(e instanceof Error ? e.message : String(e));
		}
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

/**
 * "Split plotline": pick a plotline and name the branches it splits into
 * (existing or new). Each branch gets `continues_from` set to it.
 */
export class SplitPlotlineModal extends Modal {
	private from: string;
	private branches!: CharacterListField;
	private errorEl!: HTMLElement;

	constructor(
		app: App,
		private plugin: StoryLoomPlugin,
		preselect?: string
	) {
		super(app);
		this.from = preselect ?? "";
	}

	onOpen(): void {
		const { contentEl } = this;
		this.modalEl.addClass("story-loom-modal");
		this.titleEl.setText("Split plotline");
		const names = this.plugin.index.snapshot.plotlines.map((p) => p.name);

		contentEl.createEl("p", {
			cls: "story-loom-muted",
			text: "The plotline ends, and each branch carries on from it. Your scenes stay where they are.",
		});

		if (names.length === 0) {
			contentEl.createEl("p", { text: "You don't have any plotline notes yet." });
			return;
		}
		if (!names.includes(this.from)) this.from = names[0];

		new Setting(contentEl).setName("Split").addDropdown((dd) => {
			for (const n of names) dd.addOption(n, n);
			dd.setValue(this.from).onChange((v) => (this.from = v));
		});

		// Same list control as POV and cast; every name counts as "known" so it
		// never offers to create character notes.
		this.branches = new CharacterListField(this.app, contentEl, names, () => true, "Into", "Add branch", false);
		this.errorEl = contentEl.createDiv({ cls: "story-loom-error" });

		new Setting(contentEl)
			.addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((b) => b.setButtonText("Split").setCta().onClick(() => void this.submit()));
	}

	private async submit(): Promise<void> {
		const branches = this.branches.values.filter((b) => normalizeKey(b) !== normalizeKey(this.from));
		if (branches.length === 0) return void this.errorEl.setText("Name at least one branch. It can be a new plotline.");
		try {
			for (const b of branches) {
				await linkPlotlines(this.app, this.plugin.settings, this.plugin.index, [this.from], b);
			}
			new Notice(`"${this.from}" now splits into ${branches.map((b) => `"${b}"`).join(" and ")}.`);
			this.close();
		} catch (e) {
			console.error("Story Loom: split failed", e);
			this.errorEl.setText(e instanceof Error ? e.message : String(e));
		}
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
