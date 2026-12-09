// SPEC §4.12.4: rebuild only affected directories without writing Git
// objects or relying on the reviewed tree being reachable in a fresh clone.
import { createHash } from "node:crypto";
import { isReviewObjectId } from "../features/workflow/index.ts";
import { gitReviewObject } from "./assertion-review-git.ts";
import type { CommandPorts } from "./shared.ts";

interface TreeEntry {
	readonly mode: string;
	readonly oid: string;
}

type RestoreEntry = { readonly mode: string; readonly bytes: Buffer } | null;
type Restore = ReadonlyMap<string, RestoreEntry>;

function objectId(
	kind: "tree" | "blob",
	bytes: Buffer,
	length: number,
): string {
	return createHash(length === 64 ? "sha256" : "sha1")
		.update(`${kind} ${String(bytes.length)}\0`)
		.update(bytes)
		.digest("hex");
}

function encodedTree(entries: ReadonlyMap<string, TreeEntry>): Buffer {
	const sorted = [...entries].map(([name, entry]) => ({
		name,
		entry,
		key: Buffer.from(entry.mode === "40000" ? `${name}/` : name),
	}));
	sorted.sort((left, right) => Buffer.compare(left.key, right.key));
	return Buffer.concat(
		sorted.flatMap(({ name, entry }) => [
			Buffer.from(`${entry.mode} ${name}\0`),
			Buffer.from(entry.oid, "hex"),
		]),
	);
}

async function readTree(
	ports: CommandPorts,
	oid: string,
): Promise<Map<string, TreeEntry> | undefined> {
	const text = await gitReviewObject(ports, ["ls-tree", "-z", oid]);
	if (text === undefined || (text !== "" && !text.endsWith("\0"))) {
		return undefined;
	}
	const entries = new Map<string, TreeEntry>();
	for (const row of text.split("\0").slice(0, -1)) {
		const [, mode, child, name] =
			/^(040000|100644|100755|120000|160000) (?:tree|blob|commit) ([a-f0-9]+)\t([\s\S]+)$/u.exec(
				row,
			) ?? [];
		if (
			!mode ||
			!isReviewObjectId(child) ||
			child.length !== oid.length ||
			!name ||
			name.includes("/") ||
			entries.has(name)
		) {
			return undefined;
		}
		entries.set(name, { mode: mode === "040000" ? "40000" : mode, oid: child });
	}
	return objectId("tree", encodedTree(entries), oid.length) === oid
		? entries
		: undefined;
}

async function restoreTree(
	ports: CommandPorts,
	oid: string,
	restores: Restore,
): Promise<string | undefined> {
	const entries = await readTree(ports, oid);
	if (!entries) {
		return undefined;
	}
	const children = new Map<string, Map<string, RestoreEntry>>();
	for (const [name, before] of restores) {
		const slash = name.indexOf("/");
		if (slash < 0) {
			if (before === null) {
				entries.delete(name);
			} else {
				entries.set(name, {
					mode: before.mode,
					oid: objectId("blob", before.bytes, oid.length),
				});
			}
			continue;
		}
		const dir = name.slice(0, slash);
		const items = children.get(dir) ?? new Map();
		items.set(name.slice(slash + 1), before);
		children.set(dir, items);
	}
	for (const [dir, changes] of children) {
		const entry = entries.get(dir);
		const restored =
			entry?.mode === "40000"
				? await restoreTree(ports, entry.oid, changes)
				: undefined;
		if (!restored) {
			return undefined;
		}
		if (restored === objectId("tree", Buffer.alloc(0), oid.length)) {
			entries.delete(dir);
		} else {
			entries.set(dir, { mode: "40000", oid: restored });
		}
	}
	return objectId("tree", encodedTree(entries), oid.length);
}

export async function reconstructReviewTree(
	ports: CommandPorts,
	head: string,
	restores: Restore,
): Promise<string | undefined> {
	const tree = (
		await gitReviewObject(ports, ["rev-parse", "--verify", `${head}^{tree}`])
	)?.trim();
	return isReviewObjectId(tree)
		? await restoreTree(ports, tree, restores)
		: undefined;
}
