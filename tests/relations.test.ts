import { describe, expect, it } from "vitest";
import { factionsOf, familyOf, findFactions, findFamily, oppositeOf, singularLabel, type RelationEntity } from "../src/model/relations";

const person = (name: string, fm: Record<string, unknown> = {}, aliases: string[] = []): RelationEntity => ({
	path: `Characters/${name}.md`,
	name,
	type: "character",
	aliases,
	frontmatter: fm,
});
const faction = (name: string, fm: Record<string, unknown> = {}): RelationEntity => ({
	path: `Factions/${name}.md`,
	name,
	type: "faction",
	aliases: [],
	frontmatter: fm,
});
const view = (ties: ReturnType<typeof findFamily>, name: string) =>
	familyOf(ties, `Characters/${name}.md`).map((v) =>
		v.label ? `${v.other.name}: ${v.label}${v.written ? "" : " (other note)"}` : `${name} is ${v.other.name}'s ${v.theirLabel}`
	);

describe("oppositeOf", () => {
	it("turns labels round, neutrally", () => {
		expect(oppositeOf("sister")?.opposite).toBe("sibling");
		expect(oppositeOf("Father")?.opposite).toBe("child");
		expect(oppositeOf("daughter")?.opposite).toBe("parent");
		expect(oppositeOf("wife")?.opposite).toBe("spouse");
		expect(oppositeOf("aunt")?.opposite).toBe("niece or nephew");
		expect(oppositeOf("niece or nephew")?.opposite).toBe("aunt or uncle");
		expect(oppositeOf("best friend")?.opposite).toBe("best friend");
	});
	it("handles step-, half-, great- and in-law", () => {
		expect(oppositeOf("half-brother")?.opposite).toBe("half-sibling");
		expect(oppositeOf("stepmother")?.opposite).toBe("step-child");
		expect(oppositeOf("great-grandmother")?.opposite).toBe("great-grandchild");
		expect(oppositeOf("mother-in-law")?.opposite).toBe("child-in-law");
		expect(oppositeOf("mother_in_law")?.opposite).toBe("child-in-law");
	});
	it("handles plurals", () => {
		expect(oppositeOf("children")?.opposite).toBe("parent");
		expect(oppositeOf("parents")?.opposite).toBe("child");
		expect(oppositeOf("sisters")?.opposite).toBe("sibling");
	});
	it("gives null for labels it doesn't know", () => {
		expect(oppositeOf("sworn sword")).toBeNull();
	});
});

describe("family", () => {
	it("shows a tie written on one side from both sides", () => {
		const ties = findFamily([person("Dorian", { family: { sister: "[[Mira]]" } }), person("Mira")]);
		expect(view(ties, "Dorian")).toEqual(["Mira: sister"]);
		expect(view(ties, "Mira")).toEqual(["Dorian: sibling (other note)"]);
	});
	it("shows a tie written on both sides once, as each note says it", () => {
		const ties = findFamily([
			person("Dorian", { family: { sister: "[[Mira]]" } }),
			person("Mira", { family: { brother: "[[Dorian]]" } }),
		]);
		expect(view(ties, "Dorian")).toEqual(["Mira: sister"]);
		expect(view(ties, "Mira")).toEqual(["Dorian: brother"]);
	});
	it("reads lists, aliases, plain names and the list form", () => {
		const ties = findFamily([
			person("Dorian", { family: { parents: ["[[Aldric]]", "Wenna"], sister: "Mi" } }),
			person("Mira", {}, ["Mi"]),
			person("Aldric"),
			person("Sela", { family: ["cousin: [[Mira]]", "not a pair"] }),
		]);
		expect(view(ties, "Dorian")).toEqual(["Aldric: parent", "Wenna: parent", "Mira: sister"]);
		expect(view(ties, "Aldric")).toEqual(["Dorian: child (other note)"]);
		expect(view(ties, "Mira")).toEqual(["Dorian: sibling (other note)", "Sela: cousin (other note)"]);
		// Wenna has no note but is still known.
		expect(familyOf(ties, "name:character:wenna").map((v) => [v.other.name, v.label])).toEqual([["Dorian", "child"]]);
	});
	it("labels it can't turn round are said from the other side", () => {
		const ties = findFamily([person("Dorian", { family: { "sworn sword": "[[Sela]]" } }), person("Sela")]);
		expect(view(ties, "Sela")).toEqual(["Sela is Dorian's sworn sword"]);
	});
	it("ignores junk and ties to yourself", () => {
		expect(findFamily([person("A", { family: 7 }), person("B", { family: { sister: "" } }), person("C", { family: { twin: "[[C]]" } })])).toEqual([]);
	});
});

describe("factions", () => {
	it("collects members from characters and leaders from faction notes", () => {
		const entities = [
			faction("The Guild", { leader: "[[Old Brann]]" }),
			person("Mira", { faction: "[[The Guild]]" }),
			person("Sela", { faction: ["The Guild", "[[Night Riders]]"] }),
			person("Old Brann"),
		];
		const factions = findFactions(entities);
		expect(factions.map((f) => [f.name, f.path, f.members.map((m) => m.member.name + (m.leader ? "*" : ""))])).toEqual([
			["Night Riders", null, ["Sela"]],
			["The Guild", "Factions/The Guild.md", ["Old Brann*", "Mira", "Sela"]],
		]);
		expect(factionsOf(factions, "Characters/Sela.md").map((x) => x.faction.name)).toEqual(["Night Riders", "The Guild"]);
	});
	it("a leader who also lists the faction is one member", () => {
		const f = findFactions([faction("G", { leader: "[[A]]" }), person("A", { faction: "[[G]]" })]);
		expect(f[0].members).toEqual([{ member: { key: "Characters/A.md", name: "A", path: "Characters/A.md" }, leader: true }]);
	});
});

describe("singularLabel", () => {
	it("makes known plurals singular and leaves the rest", () => {
		expect(singularLabel("parents")).toBe("parent");
		expect(singularLabel("Children")).toBe("Child");
		expect(singularLabel("half-sisters")).toBe("half-sister");
		expect(singularLabel("sis")).toBe("sis");
		expect(singularLabel("boss")).toBe("boss");
		expect(singularLabel("sworn swords")).toBe("sworn swords");
	});
});
