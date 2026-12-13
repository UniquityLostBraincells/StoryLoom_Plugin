/**
 * Shows `%% scene | ... %%` lines as a styled divider instead of raw text:
 * - in Live Preview (the normal editing mode): the divider replaces the line,
 *   and the raw line comes back when the cursor is on it, so it can be edited;
 * - in Reading view: the divider is drawn where the hidden comment sits.
 * Source mode still shows the raw text. Nothing here changes the file.
 */

import { RangeSetBuilder, type Extension } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import { editorInfoField, editorLivePreviewField, type MarkdownPostProcessorContext, TFile, setIcon } from "obsidian";
import type { StoryIndex } from "../model/index";
import { findSceneBreaks } from "../model/parser";
import type { SceneBreak, SceneOverrides } from "../model/types";

// ---------------------------------------------------------------------------
// The divider itself (shared by both modes)
// ---------------------------------------------------------------------------

export function renderSceneDivider(index: StoryIndex, o: SceneOverrides): HTMLElement {
	const el = createDiv({ cls: "story-loom-scene-break" });

	const head = el.createDiv({ cls: "story-loom-sb-head" });
	head.createSpan({ cls: "story-loom-sb-rule" });
	head.createSpan({ cls: "story-loom-sb-title", text: o.title ?? "New scene" });
	head.createSpan({ cls: "story-loom-sb-rule" });

	const chips: [string, string, string | null][] = [];
	if (o.pov?.length) chips.push(["eye", o.pov.map((p) => p.name).join(", "), null]);
	if (o.cast?.length) chips.push(["users", o.cast.map((p) => p.name).join(", "), null]);
	if (o.plotline) {
		const note = index.findPlotline(o.plotline.name);
		chips.push(["git-branch", o.plotline.name, note ? note.color ?? "var(--interactive-accent)" : null]);
	}
	if (o.where) chips.push(["map-pin", o.where.name, null]);

	if (chips.length) {
		const row = el.createDiv({ cls: "story-loom-sb-chips" });
		for (const [icon, text, color] of chips) {
			const chip = row.createSpan({ cls: "story-loom-sb-chip" });
			const i = chip.createSpan({ cls: "story-loom-sb-icon" });
			setIcon(i, icon);
			if (color) i.style.color = color;
			chip.createSpan({ text });
		}
	}
	return el;
}

// ---------------------------------------------------------------------------
// Live Preview
// ---------------------------------------------------------------------------

class SceneDividerWidget extends WidgetType {
	constructor(
		private index: StoryIndex,
		private lineText: string,
		private overrides: SceneOverrides
	) {
		super();
	}
	eq(other: SceneDividerWidget): boolean {
		return other.lineText === this.lineText;
	}
	toDOM(): HTMLElement {
		return renderSceneDivider(this.index, this.overrides);
	}
	// Let clicks through to the editor: clicking puts the cursor on the line,
	// which shows the raw text for editing.
	ignoreEvent(): boolean {
		return false;
	}
}

export function sceneDividerEditorExtension(index: StoryIndex): Extension {
	return ViewPlugin.fromClass(
		class {
			decorations: DecorationSet = Decoration.none;
			private breaks: SceneBreak[] = [];

			constructor(view: EditorView) {
				this.scan(view);
				this.decorations = this.build(view);
			}

			update(u: ViewUpdate): void {
				const modeChanged =
					u.startState.field(editorLivePreviewField, false) !== u.state.field(editorLivePreviewField, false);
				if (u.docChanged || modeChanged) this.scan(u.view);
				if (u.docChanged || modeChanged || u.selectionSet || u.focusChanged) {
					this.decorations = this.build(u.view);
				}
			}

			/** Find the scene break lines, only in chapter notes. */
			private scan(view: EditorView): void {
				const file = view.state.field(editorInfoField, false)?.file;
				const isChapter = file instanceof TFile && index.isChapter(file);
				this.breaks = isChapter ? findSceneBreaks(view.state.doc.toString()) : [];
			}

			private build(view: EditorView): DecorationSet {
				if (this.breaks.length === 0 || !view.state.field(editorLivePreviewField, false)) return Decoration.none;
				const { doc, selection } = view.state;
				const builder = new RangeSetBuilder<Decoration>();
				for (const b of this.breaks) {
					if (b.line + 1 > doc.lines) continue;
					const line = doc.line(b.line + 1);
					// Cursor or selection on this line → show the raw text so it can be edited.
					const touched = selection.ranges.some((r) => r.from <= line.to && r.to >= line.from);
					if (touched && view.hasFocus) continue;
					builder.add(
						line.from,
						line.to,
						Decoration.replace({ widget: new SceneDividerWidget(index, line.text, b.overrides) })
					);
				}
				return builder.finish();
			}
		},
		{ decorations: (v) => v.decorations }
	);
}

// ---------------------------------------------------------------------------
// Reading view
// ---------------------------------------------------------------------------

/**
 * Obsidian hides %% comments in Reading view, so the divider is added to the
 * top of the first section that comes after the scene break line(s).
 * A section made only of scene breaks draws nothing, so a break is never drawn twice.
 */
export function sceneDividerPostProcessor(index: StoryIndex) {
	let lastText = "";
	let lastBreaks = new Map<number, SceneOverrides>();

	return (el: HTMLElement, ctx: MarkdownPostProcessorContext): void => {
		const file = index.app.vault.getAbstractFileByPath(ctx.sourcePath);
		if (!(file instanceof TFile) || !index.isChapter(file)) return;
		const info = ctx.getSectionInfo(el);
		if (!info) return;

		if (info.text !== lastText) {
			lastText = info.text;
			lastBreaks = new Map(findSceneBreaks(info.text).map((b) => [b.line, b.overrides]));
		}
		if (lastBreaks.size === 0) return;

		const lines = info.text.split(/\r?\n/);
		const isGap = (i: number) => lines[i].trim() === "" || lastBreaks.has(i);

		// This section is only scene breaks: the next section draws them.
		let onlyBreaks = true;
		for (let i = info.lineStart; i <= info.lineEnd && i < lines.length; i++) {
			if (!isGap(i)) onlyBreaks = false;
		}
		if (onlyBreaks) return;

		const found: SceneOverrides[] = [];
		for (let i = info.lineStart - 1; i >= 0 && isGap(i); i--) {
			const o = lastBreaks.get(i);
			if (o) found.unshift(o);
		}
		for (let k = found.length - 1; k >= 0; k--) el.prepend(renderSceneDivider(index, found[k]));
	};
}
