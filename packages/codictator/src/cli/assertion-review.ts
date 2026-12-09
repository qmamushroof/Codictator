// SPEC §4.12.4 and §7.11: bind the receipt to Git's reviewed index,
// keeping command-owned metadata separate from the reviewed tree.
import {
	type AssertionReviewSnapshot,
	assertionReplacementsOf,
	assertionReviewReceiptOf,
	checkReview,
	integrityExceptionId,
	isReviewObjectId,
	isTaskId,
	type ReviewFindingsFile,
	type TaskRecord,
} from "../features/workflow/index.ts";
import type { Result } from "../kernel/index.ts";
import { parseJson, stableStringify } from "../kernel/index.ts";
import {
	assertionText,
	gitReviewObject,
	plannedMetadata,
	reviewedEntry,
} from "./assertion-review-git.ts";
import {
	assertionReviewerIdentity,
	observedAssertionAuthors,
} from "./assertion-review-identity.ts";
import type { CommandPorts, CommandRequest } from "./shared.ts";
import { fail, writeStateText } from "./shared.ts";
import { branchOf, writeTask } from "./tasks.ts";

export async function submitAssertionReview(
	req: CommandRequest,
	ports: CommandPorts,
	task: TaskRecord,
	file: string,
	session: string | undefined,
	input: ReviewFindingsFile,
	rawInput: string,
): Promise<Result<number>> {
	const reject = (message: string): Result<number> =>
		fail(
			"CDX-E607",
			message,
			"Submit a fresh review of the exact staged assertion replacement.",
			req.json,
		);
	const {
		base,
		tree,
		acknowledgedExceptions: ids,
		reviewerSession: reviewer,
	} = input;
	const rounds = task.reviews ?? [];
	const round = rounds.length + 1;
	const taskPath = `.codictator/tasks/${task.id}.json`;
	const receiptPath = `.codictator/reviews/${task.id}-r${round}.json`;
	const declared = task.integrityExceptions ?? [];
	const replacements = assertionReplacementsOf(declared);
	if (
		!isTaskId(task.id) ||
		task.phase !== "review" ||
		task.branch !== (await branchOf(ports.root)) ||
		file !== receiptPath ||
		input.receipt !== undefined ||
		!reviewer ||
		reviewer.trim() !== reviewer ||
		!isReviewObjectId(base) ||
		!isReviewObjectId(tree) ||
		!Array.isArray(ids) ||
		!replacements ||
		replacements.length === 0 ||
		ids.length !== declared.length ||
		!declared.every((entry) => ids.includes(integrityExceptionId(entry))) ||
		new Set(ids).size !== ids.length
	) {
		return reject(
			"assertion review has invalid task, round path, bindings, or acknowledgments",
		);
	}
	const actualTree = (await gitReviewObject(ports, ["write-tree"]))?.trim();
	const resolvedBase = (
		await gitReviewObject(ports, ["rev-parse", "--verify", `${base}^{commit}`])
	)?.trim();
	if (
		tree !== actualTree ||
		base !== resolvedBase ||
		(await gitReviewObject(ports, [
			"merge-base",
			"--is-ancestor",
			base,
			"HEAD",
		])) === undefined ||
		(await reviewedEntry(ports, tree, receiptPath)) !== null
	) {
		return reject(
			"review does not match the staged tree or lacks an eligible reviewer identity",
		);
	}
	const identity = await assertionReviewerIdentity(
		req,
		ports,
		tree,
		reviewer,
		session,
	);
	const authors = await observedAssertionAuthors(
		ports,
		base,
		tree,
		task.phases[0]?.enteredAt,
	);
	if (!identity || !authors) {
		return reject("review lacks an eligible reviewer identity");
	}
	const verdict = await checkReview(
		{
			trigger: "pre-tool",
			scope: { files: [] },
			now: ports.clock.now(),
			configHash: "unknown",
		},
		input,
		{
			tree,
			authorSessions: [...(task.authorSessions ?? []), ...authors],
			reviewerSessions: rounds.map((prior) => prior.reviewerSession),
			completedRounds: rounds.length,
		},
	);
	if (verdict.length > 0) {
		return reject(verdict.map((finding) => finding.message).join("\n"));
	}
	for (const replacement of replacements) {
		const oldText = assertionText(
			await reviewedEntry(ports, base, replacement.path),
			replacement.replacement.before,
		);
		const newText = assertionText(
			await reviewedEntry(ports, tree, replacement.path),
			replacement.replacement.after,
		);
		if (
			!ids.includes(replacement.id) ||
			oldText === undefined ||
			newText === undefined ||
			oldText === newText
		) {
			return reject(
				"review acknowledgment does not match the declared assertion pair",
			);
		}
	}

	const metadata = plannedMetadata(task, taskPath);
	if (!metadata) {
		return reject(
			"task must name its exact history and applicable bug registry paths",
		);
	}
	const snapshots: Array<AssertionReviewSnapshot> = [];
	for (const file of metadata) {
		const entry = await reviewedEntry(ports, tree, file);
		if (entry === undefined || (entry === null && file === taskPath)) {
			return reject("reviewed metadata is missing or unreadable");
		}
		if (file === taskPath && entry !== null) {
			const parsed = parseJson(entry.text);
			if (
				!parsed.ok ||
				stableStringify(parsed.value) !== stableStringify(task)
			) {
				return reject("the staged task differs from the active task record");
			}
		}
		snapshots.push({
			path: file,
			entry: entry && {
				mode: entry.mode,
				bytes: Buffer.from(entry.text, "utf8").toString("base64"),
			},
		});
	}
	const receipt = assertionReviewReceiptOf({
		taskId: task.id,
		round,
		base,
		tree,
		snapshots,
	});
	if (
		!receipt ||
		(await gitReviewObject(ports, ["write-tree"]))?.trim() !== tree
	) {
		return reject(
			"receipt exceeds metadata limits or the index changed during submission",
		);
	}
	const record = {
		...input,
		round,
		identity,
		receipt,
	};
	const written = await writeStateText(
		ports.root,
		receiptPath,
		`${stableStringify(record)}\n`,
	);
	if (!written.ok) {
		return reject(written.error.message);
	}
	const saved = await writeTask(ports.root, {
		...task,
		reviews: [
			...rounds,
			{
				round,
				base,
				tree,
				reviewerSession: reviewer,
				identity,
				openBlockers: 0,
				openMajors: 0,
				acknowledgedExceptions: ids,
				at: ports.clock.now(),
			},
		],
	});
	if (!saved.ok) {
		await writeStateText(ports.root, receiptPath, rawInput);
	}
	return saved;
}
