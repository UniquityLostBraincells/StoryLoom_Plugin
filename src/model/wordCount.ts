/**
 * Word counts (stage 3, step 1).
 *
 * Words are counted in the same "prose only" text as stage 2 (see
 * proseLines in appearances.ts: no properties, scene break lines,
 * %% comments %%, code), with summary callouts also left out.
 *
 * Within that text:
 * - a link counts as the words it shows: [[Mira|her]] is "her",
 *   [[The Old Mill]] is "The Old Mill"; embeds (![[map.png]]) count nothing;
 * - a Markdown link [text](url) counts its text only;
 * - #setup/… and #payoff/… tags, HTML tags and bare URLs count nothing;
 * - a word is a run of letters or digits, and may contain an apostrophe or a
 *   hyphen ("don't", "well-known" are one word each). Dashes, "* * *" and
 *   other punctuation on their own count nothing.
 *
 * Pure functions, no Obsidian imports, so they can be unit tested.
 */

const EMBED = /!\[\[[^\]]*\]\]/g;
const WIKILINK = /\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g;
const MD_IMAGE = /!\[[^\]]*\]\([^)]*\)/g;
const MD_LINK = /\[([^\]]*)\]\([^)]*\)/g;
const HTML_TAG = /<\/?[a-zA-Z][^>]*>/g;
const URL = /\bhttps?:\/\/\S+/g;
const STORY_TAG = /(^|\s)#(?:setup|payoff)\/[^\s#]*/gi;
const WORD = /[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu;

/** What a link shows when it has no |alias: its target, with heading/block marks read as spaces. */
function shownLinkText(target: string): string {
	return target.replace(/[#^]/g, " ");
}

/** Count the words in a piece of prose. */
export function countWords(text: string): number {
	const cleaned = text
		.replace(EMBED, " ")
		.replace(WIKILINK, (_m, target: string, alias: string | undefined) =>
			` ${alias !== undefined ? alias : shownLinkText(target)} `
		)
		.replace(MD_IMAGE, " ")
		.replace(MD_LINK, " $1 ")
		.replace(HTML_TAG, " ")
		.replace(URL, " ")
		.replace(STORY_TAG, "$1 ");
	return cleaned.match(WORD)?.length ?? 0;
}

/**
 * Blank out the given line ranges (end exclusive), keeping line numbers.
 * Used to leave summary callouts out of the counted text.
 */
export function blankRanges(lines: string[], ranges: { start: number; end: number }[]): string[] {
	const out = lines.slice();
	for (const r of ranges) {
		for (let i = Math.max(0, r.start); i < Math.min(out.length, r.end); i++) out[i] = "";
	}
	return out;
}

/** "1 word", "2,340 words". */
export function formatWordCount(n: number): string {
	return `${n.toLocaleString("en-US")} ${n === 1 ? "word" : "words"}`;
}
