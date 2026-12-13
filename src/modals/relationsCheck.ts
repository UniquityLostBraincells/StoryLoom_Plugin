/**
 * TEMPORARY (stage 2, step 3): "Show family and factions".
 * For every character: their family, from both sides, and their factions.
 * Then every faction with its members. It's here so the relationships can be
 * checked before the graph is built on them, and will be removed later.
 */

import { App, Modal } from "obsidian";
import { factionsOf, familyOf } from "../model/relations";
import type { StorySnapshot } from "../model/types";

export class RelationsModal extends Modal {
	constructor(
		app: App,
		private snap: StorySnapshot
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl, snap } = this;
		this.modalEl.addClass("story-loom-modal", "story-loom-appearances");
		this.titleEl.setText("Family and factions");

		// Characters with notes, plus anyone named in a family field who has none.
		const people = new Map<string, string>();
		for (const e of snap.entities) if (e.type === "character") people.set(e.path, e.name);
		for (const t of snap.family) people.set(t.to.key, t.to.name);

		let any = false;
		for (const [key, name] of [...people].sort((a, b) => a[1].localeCompare(b[1]))) {
			const family = familyOf(snap.family, key);
			const factions = factionsOf(snap.factions, key);
			if (!family.length && !factions.length) continue;
			any = true;

			const box = contentEl.createDiv({ cls: "story-loom-appearances-scene" });
			box.createEl("h4", { text: name });
			for (const f of family) {
				const row = box.createDiv({ cls: "story-loom-appearances-item" });
				const text = f.label
					? `${f.other.name} is ${name}'s ${f.label}`
					: `${name} is ${f.other.name}'s ${f.theirLabel}`;
				row.createSpan({ text });
				row.createSpan({
					cls: "story-loom-appearances-how",
					text: f.written ? "written here" : `from ${f.other.name}'s note`,
				});
				if (f.other.path === null) row.createSpan({ cls: "story-loom-appearances-nonote", text: "no note" });
			}
			for (const { faction, leader } of factions) {
				const row = box.createDiv({ cls: "story-loom-appearances-item" });
				row.createSpan({ text: `${leader ? "Leads" : "In"} ${faction.name}` });
				if (faction.path === null) row.createSpan({ cls: "story-loom-appearances-nonote", text: "no note" });
			}
		}

		if (snap.factions.length) {
			contentEl.createEl("h3", { text: "Factions" });
			for (const f of snap.factions) {
				const row = contentEl.createDiv({ cls: "story-loom-appearances-row" });
				row.createSpan({ cls: "story-loom-appearances-label", text: f.name });
				const names = f.members.map((m) => (m.leader ? `${m.member.name} (leader)` : m.member.name));
				row.createSpan({ text: names.length ? names.join(", ") : "No members yet" });
			}
		}

		if (!any && !snap.factions.length) {
			contentEl.createDiv({
				cls: "story-loom-appearances-empty",
				text: "No family or factions yet. Add family: or faction: to a character note.",
			});
		}
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
