// SPEC §4.10.4 and §7.11: attach a precise assertion pair to the active task.
import { parseArgs } from "node:util";
import {
	assertionReplacementsOf,
	isReviewObjectId,
} from "../features/workflow/index.ts";
import { globMatch, ok, parseJson, type Result } from "../kernel/index.ts";
import {
	assertionText,
	gitReviewObject,
	reviewedEntry,
} from "./assertion-review-git.ts";
import { observedAssertionAuthors } from "./assertion-review-identity.ts";
import {
	type CommandRequest,
	fail,
	portsFor,
	printHuman,
	usageError,
} from "./shared.ts";
import { branchOf, readTask, writeTask } from "./tasks.ts";

const USAGE =
	"usage: codictator task assertion-exception --id <T-####> --base <commit> --entry <JSON>";

export async function taskAssertionException(
	req: CommandRequest,
	root: string,
): Promise<Result<number>> {
	let options: {
		readonly id?: string;
		readonly base?: string;
		readonly entry?: string;
	};
	try {
		options = parseArgs({
			args: req.args.slice(1),
			options: {
				id: { type: "string" },
				base: { type: "string" },
				entry: { type: "string" },
			},
		}).values;
	} catch {
		return usageError(USAGE);
	}
	const { id, base, entry } = options;
	if (!id || !isReviewObjectId(base) || !entry) {
		return usageError(USAGE);
	}
	const reject = (message: string): Result<number> =>
		fail(
			"CDX-E607",
			message,
			"Declare a new exact pair of staged and base assertions in the active task.",
			req.json,
		);
	const task = await readTask(root, id);
	const json = parseJson(entry);
	const replacement = json.ok
		? assertionReplacementsOf([json.value])?.[0]
		: undefined;
	if (
		!task ||
		!replacement ||
		(task.phase !== "implementation" && task.phase !== "validation") ||
		task.branch !== (await branchOf(root)) ||
		!task.files.allow.some((pattern) => globMatch(pattern, replacement.path)) ||
		!assertionReplacementsOf([...(task.integrityExceptions ?? []), replacement])
	) {
		return reject(
			"invalid assertion declaration for the active task or duplicate exception ID",
		);
	}
	const ports = await portsFor(root);
	if (!ports.ok) {
		return reject(ports.error.message);
	}
	const args = ["merge-base", "--is-ancestor", base, "HEAD"];
	const tree = (await gitReviewObject(ports.value, ["write-tree"]))?.trim();
	if (
		!isReviewObjectId(tree) ||
		(await gitReviewObject(ports.value, args)) === undefined
	) {
		return reject("cannot resolve the staged tree or selected base");
	}
	const before = assertionText(
		await reviewedEntry(ports.value, base, replacement.path),
		replacement.replacement.before,
	);
	const after = assertionText(
		await reviewedEntry(ports.value, tree, replacement.path),
		replacement.replacement.after,
	);
	if (
		!before ||
		!after ||
		before === after ||
		(await gitReviewObject(ports.value, ["write-tree"]))?.trim() !== tree
	) {
		return reject(
			"the current staged and base entries do not match the assertion pair",
		);
	}
	const observed = await observedAssertionAuthors(
		ports.value,
		base,
		tree,
		task.phases[0]?.enteredAt,
	);
	if (!observed) {
		return reject("cannot read author evidence for the staged replacement");
	}
	const authorSessions = [
		...new Set([...(task.authorSessions ?? []), ...observed]),
	];
	const saved = await writeTask(root, {
		...task,
		authorSessions,
		integrityExceptions: [...(task.integrityExceptions ?? []), replacement],
	});
	if (!saved.ok) {
		return saved;
	}
	printHuman(
		`declared assertion exception ${replacement.id} for ${task.id}`,
		req.quiet,
	);
	return ok(0);
}
