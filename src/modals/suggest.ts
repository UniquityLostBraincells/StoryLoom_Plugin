import { AbstractInputSuggest, App } from "obsidian";

/**
 * A text box that suggests from a list as you type, but still lets you type
 * something new. Used for plotline, POV and place fields.
 */
export class ListSuggest extends AbstractInputSuggest<string> {
	constructor(
		app: App,
		private inputEl: HTMLInputElement,
		private getItems: () => string[]
	) {
		super(app, inputEl);
		this.onSelect((value) => {
			this.setValue(value);
			// Let listeners (like the "new plotline" checkbox) see the change.
			this.inputEl.dispatchEvent(new Event("input"));
			this.close();
		});
	}

	protected getSuggestions(query: string): string[] {
		const q = query.trim().toLowerCase();
		const items = this.getItems();
		if (q === "") return items;
		const starts = items.filter((i) => i.toLowerCase().startsWith(q));
		const contains = items.filter((i) => !i.toLowerCase().startsWith(q) && i.toLowerCase().includes(q));
		return [...starts, ...contains];
	}

	renderSuggestion(value: string, el: HTMLElement): void {
		el.setText(value);
	}
}
