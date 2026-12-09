// SPEC §4.12.4: read exact entries from Git, independent of the worktree.
import {
	type AssertionRange,
	isReviewObjectId,
	singleAssertionText,
	type TaskRecord,
} from "../features/workflow/index.ts";
import { parseJson } from "../kernel/index.ts";
import type { CommandPorts } from "./shared.ts";

export async function gitReviewObject(
	ports: CommandPorts,
	args: ReadonlyArray<string>,
	stdin?: string,
): Promise<string | undefined> {
	const result = await ports.proc.run(["git", ...args], {
		cwd: ports.root,
		env: { GIT_LITERAL_PATHSPECS: "1", GIT_NO_REPLACE_OBJECTS: "1" },
		timeoutMs: 15000,
		maxOutputBytes: 1024 * 1024,
		...(stdin === undefined ? {} : { stdin }),
	});
	return result.code === 0 && !result.truncated ? result.stdout : undefined;
}

export async function reviewedEntry(
	ports: CommandPorts,
	tree: string,
	file: string,
): Promise<
	{ mode: "100644" | "100755"; blob: string; text: string } | null | undefined
> {
	const listed = await gitReviewObject(ports, [
		"ls-tree",
		"-z",
		tree,
		"--",
		file,
	]);
	if (listed === "") {
		return null;
	}
	const entry = /^(100644|100755) blob ([a-f0-9]+)\t([^\0]+)\0$/u.exec(
		listed ?? "",
	);
	const mode = entry?.[1];
	const blob = entry?.[2];
	if (
		(mode !== "100644" && mode !== "100755") ||
		!isReviewObjectId(blob) ||
		entry?.[3] !== file
	) {
		return undefined;
	}
	const text = await gitReviewObject(ports, ["cat-file", "blob", blob]);
	// The process port decodes UTF-8. Verify that it preserved every byte
	// before serializing the metadata or interpreting source lines.
	if (
		text === undefined ||
		(await gitReviewObject(ports, ["hash-object", "--stdin"], text))?.trim() !==
			blob
	) {
		return undefined;
	}
	return { mode, blob, text };
}

export function assertionText(
	entry: Awaited<ReturnType<typeof reviewedEntry>>,
	range: AssertionRange,
): string | undefined {
	if (!entry || entry.mode !== range.mode || entry.blob !== range.blob) {
		return undefined;
	}
	const lines = entry.text.split(/\r?\n/u);
	if (range.lastLine > lines.length) {
		return undefined;
	}
	return singleAssertionText(
		lines.slice(range.firstLine - 1, range.lastLine).join("\n"),
	);
}

export function plannedMetadata(
	task: TaskRecord,
	taskPath: string,
): Array<string> | undefined {
	const history = task.files.allow.filter((file) =>
		/^docs\/HISTORY\/\d{4}-\d{2}-\d{2}\.md$/u.test(file),
	);
	const bugs = task.files.allow.filter((file) =>
		/^docs\/BUGS\/[\w-]+\.md$/u.test(file),
	);
	if (history.length !== 1 || (task.type === "fix" && bugs.length !== 1)) {
		return undefined;
	}
	return [taskPath, ...history, ...(task.type === "fix" ? bugs : [])];
}

export async function configuredReviewHarnesses(
	ports: CommandPorts,
	tree: string,
): Promise<ReadonlyArray<string> | undefined> {
	const config = await reviewedEntry(ports, tree, ".codictator/config.json");
	if (!config) {
		return undefined;
	}
	const parsed = parseJson(config.text);
	if (
		!parsed.ok ||
		typeof parsed.value !== "object" ||
		parsed.value === null ||
		!("harnesses" in parsed.value) ||
		!Array.isArray(parsed.value.harnesses) ||
		!parsed.value.harnesses.every((entry: unknown) => typeof entry === "string")
	) {
		return undefined;
	}
	return parsed.value.harnesses;
}
