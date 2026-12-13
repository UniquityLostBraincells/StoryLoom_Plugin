/**
 * TEMPORARY (stage 2, step 1): "Show who appears in this chapter".
 * Lists, for each scene of a chapter, the characters, places, factions and lore
 * the story index found, and how. It's here so the detection can be checked
 * before the graph is built on it, and will be removed later.
 */

import { App, Modal } from "obsidian";
import type { Appearance, AppearanceHow, Chapter, EntityType } from "../model/types";

const HOW_LABEL: Record<AppearanceHow, string> = {
	pov: "POV",
	cast: "cast",
	where: "where",
	link: "linked",
	mention: "named",
};

const GROUPS: { type: EntityType; label: string }[] = [
	{ type: "character", label: "Characters" },
	{ type: "place", label: "Places" },
	{ type: "faction", label: "Factions" },
	{ type: "lore", label: "Lore" },
];

export class AppearancesModal extends Modal {
	constructor(
		app: App,
		private chapter: Chapter
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl, chapter } = this;
		this.modalEl.addClass("story-loom-modal", "story-loom-appearances");
		this.titleEl.setText(`Who appears in "${chapter.title}"`);

		for (const scene of chapter.scenes) {
			const box = contentEl.createDiv({ cls: "story-loom-appearances-scene" });
			box.createEl("h4", { text: scene.title ?? (scene.index === 0 ? "Opening scene" : `Scene ${scene.index + 1}`) });
			if (scene.appearances.length === 0) {
				box.createDiv({ cls: "story-loom-appearances-empty", text: "Nobody found in this scene." });
				continue;
			}
			for (const g of GROUPS) {
				const list = scene.appearances.filter((a) => a.type === g.type);
				if (!list.length) continue;
				const row = box.createDiv({ cls: "story-loom-appearances-row" });
				row.createSpan({ cls: "story-loom-appearances-label", text: g.label });
				const items = row.createDiv({ cls: "story-loom-appearances-items" });
				for (const a of list) this.renderItem(items, a);
			}
		}
	}

	private renderItem(parent: HTMLElement, a: Appearance): void {
		const item = parent.createDiv({ cls: "story-loom-appearances-item" });
		item.createSpan({ cls: "story-loom-appearances-name", text: a.name });
		const how = a.how.map((h) => HOW_LABEL[h]);
		if (a.mentions > 1) how.push(`${a.mentions}×`);
		item.createSpan({ cls: "story-loom-appearances-how", text: how.join(", ") });
		if (a.path === null) item.createSpan({ cls: "story-loom-appearances-nonote", text: "no note" });
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
