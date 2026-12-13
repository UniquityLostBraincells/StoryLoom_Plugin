/**
 * TEMPORARY (stage 2, step 2): "Show which characters share scenes".
 * Lists every pair of characters who appear in the same scene, how many scenes
 * they share, and which. It's here so the counts can be checked before the
 * graph is built on them, and will be removed later.
 */

import { App, Modal } from "obsidian";
import type { StorySnapshot } from "../model/types";

export class PairsModal extends Modal {
	constructor(
		app: App,
		private snap: StorySnapshot
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl, snap } = this;
		this.modalEl.addClass("story-loom-modal", "story-loom-appearances");
		this.titleEl.setText("Characters who share scenes");

		if (snap.pairs.length === 0) {
			contentEl.createDiv({
				cls: "story-loom-appearances-empty",
				text: "No two characters share a scene yet.",
			});
			return;
		}

		contentEl.createDiv({
			cls: "story-loom-appearances-empty",
			text: "“Both there” counts scenes where both are POV or cast, not just named or linked.",
		});

		const chapters = new Map(snap.chapters.map((c) => [c.path, c]));
		for (const pair of snap.pairs) {
			const box = contentEl.createDiv({ cls: "story-loom-appearances-scene" });
			const head = box.createDiv({ cls: "story-loom-appearances-item" });
			head.createSpan({ cls: "story-loom-appearances-name", text: `${pair.a.name} & ${pair.b.name}` });
			const n = pair.scenes.length;
			head.createSpan({
				cls: "story-loom-appearances-how",
				text: `${n} ${n === 1 ? "scene" : "scenes"} · both there in ${pair.present}`,
			});

			const where = pair.scenes.map((ref) => {
				const c = chapters.get(ref.chapterPath);
				const scene = c?.scenes.find((s) => s.index === ref.sceneIndex);
				const num = c?.number ?? "–";
				return scene?.title ? `${num} · ${scene.title}` : `${num} · ${c?.title ?? ref.chapterPath}`;
			});
			box.createDiv({ cls: "story-loom-appearances-how", text: where.join("   ·   ") });
		}
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
