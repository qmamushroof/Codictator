// SPEC §4.10.4: only matching, reconstructable review evidence can
// authorize a single assertion replacement on a committed L4 range.
import {
	type AssertionReplacementException,
	type AssertionReviewReceipt,
	assertionReplacementsOf,
	assertionReviewReceiptOf,
	checkReview,
	integrityExceptionId,
	isReviewObjectId,
	type ReviewFindingsFile,
	type ReviewRound,
	type TaskRecord,
} from "../features/workflow/index.ts";
import { parseJson, stableStringify } from "../kernel/index.ts";
import {
	assertionText,
	configuredReviewHarnesses,
	gitReviewObject,
	reviewedEntry,
} from "./assertion-review-git.ts";
import { metadataMatches } from "./assertion-review-metadata.ts";
import type { CiRange } from "./ci-range.ts";
import type { CommandPorts } from "./shared.ts";

export interface ApprovedAssertion extends AssertionReplacementException {
	readonly taskId: string;
	readonly identity: ReviewRound["identity"];
}

async function plainJson(
	ports: CommandPorts,
	head: string,
	file: string,
): Promise<object | undefined> {
	const found = await reviewedEntry(ports, head, file);
	const parsed = found && parseJson(found.text);
	return parsed?.ok &&
		parsed.value &&
		typeof parsed.value === "object" &&
		!Array.isArray(parsed.value)
		? parsed.value
		: undefined;
}

function receiptMatchesRound(
	input: ReviewFindingsFile,
	receipt: AssertionReviewReceipt,
	task: TaskRecord,
	round: ReviewRound,
	base: string,
): boolean {
	const { tree, reviewerSession, acknowledgedExceptions: ids } = round;
	const declared = task.integrityExceptions ?? [];
	return (
		input.version === 1 &&
		Array.isArray(input.findings) &&
		input.findings.every(
			(finding) => finding !== null && typeof finding === "object",
		) &&
		Array.isArray(ids) &&
		ids.length === declared.length &&
		new Set(ids).size === ids.length &&
		declared.every((exception) =>
			ids.includes(integrityExceptionId(exception)),
		) &&
		round.openBlockers === 0 &&
		round.openMajors === 0 &&
		typeof reviewerSession === "string" &&
		reviewerSession.trim() === reviewerSession &&
		reviewerSession !== "" &&
		(round.identity === "declared" || round.identity === "observed") &&
		input.identity === round.identity &&
		input.reviewerSession === reviewerSession &&
		receipt.taskId === task.id &&
		input.round === round.round &&
		receipt.round === round.round &&
		input.base === base &&
		receipt.base === base &&
		round.base === base &&
		input.tree === tree &&
		receipt.tree === tree &&
		stableStringify(input.acknowledgedExceptions) === stableStringify(ids)
	);
}

async function validPair(
	ports: CommandPorts,
	range: CiRange,
	exception: AssertionReplacementException,
): Promise<boolean> {
	const {
		path,
		replacement: { before, after },
	} = exception;
	const oldText = assertionText(
		await reviewedEntry(ports, range.base, path),
		before,
	);
	const newText = assertionText(
		await reviewedEntry(ports, range.head, path),
		after,
	);
	if (oldText === undefined || newText === undefined || oldText === newText) {
		return false;
	}
	const diff = await gitReviewObject(ports, [
		"diff",
		"--no-ext-diff",
		"--no-textconv",
		"--unified=0",
		range.base,
		range.head,
		"--",
		path,
	]);
	return [
		...(diff ?? "").matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gmu),
	].some(([, startOld, countOld, startNew, countNew]) => {
		const firstOld = Number(startOld);
		const firstNew = Number(startNew);
		const lengthOld = Number(countOld ?? 1);
		const lengthNew = Number(countNew ?? 1);
		return (
			lengthOld > 0 &&
			lengthNew > 0 &&
			firstOld <= before.lastLine &&
			firstOld + lengthOld > before.firstLine &&
			firstNew <= after.lastLine &&
			firstNew + lengthNew > after.firstLine
		);
	});
}

async function committedApproval(
	ports: CommandPorts,
	range: CiRange,
	taskPath: string,
): Promise<Array<ApprovedAssertion>> {
	const task = (await plainJson(ports, range.head, taskPath)) as
		| TaskRecord
		| undefined;
	const replacements = assertionReplacementsOf(task?.integrityExceptions);
	const round = Array.isArray(task?.reviews) ? task.reviews.at(-1) : undefined;
	if (
		task?.version !== 1 ||
		taskPath !== `.codictator/tasks/${task.id}.json` ||
		!Array.isArray(task.files?.allow) ||
		!task.files.allow.every((file) => typeof file === "string") ||
		!replacements?.length ||
		!round ||
		!Number.isSafeInteger(round.round) ||
		round.round < 1
	) {
		return [];
	}
	const receiptPath = `.codictator/reviews/${task.id}-r${round.round}.json`;
	const input = (await plainJson(ports, range.head, receiptPath)) as
		| ReviewFindingsFile
		| undefined;
	const receipt = assertionReviewReceiptOf(input?.receipt);
	if (
		!input ||
		!receipt ||
		!receiptMatchesRound(input, receipt, task, round, range.base)
	) {
		return [];
	}
	const configured = await configuredReviewHarnesses(ports, range.head);
	if (
		!configured ||
		(round.identity === "declared") !==
			configured.every((entry) => entry === "universal")
	) {
		return [];
	}
	const prior = await metadataMatches(
		ports,
		range.head,
		task,
		round,
		receipt,
		taskPath,
		receiptPath,
	);
	if (
		!prior ||
		(prior.authorSessions !== undefined &&
			!Array.isArray(prior.authorSessions)) ||
		(prior.reviews ?? []).some(
			(entry) => !entry || typeof entry.reviewerSession !== "string",
		)
	) {
		return [];
	}
	const invalid = await checkReview(
		{
			trigger: "review",
			scope: { files: [] },
			configHash: "unknown",
			now: ports.clock.now(),
		},
		input,
		{
			tree: receipt.tree,
			authorSessions: prior.authorSessions ?? [],
			reviewerSessions: (prior.reviews ?? []).map(
				(entry) => entry.reviewerSession,
			),
			completedRounds: (prior.reviews ?? []).length,
		},
	);
	if (invalid.length > 0) {
		return [];
	}
	const approvals: Array<ApprovedAssertion> = [];
	for (const replacement of replacements) {
		if (!(await validPair(ports, range, replacement))) {
			return [];
		}
		approvals.push({
			...replacement,
			taskId: task.id,
			identity: round.identity,
		});
	}
	return approvals;
}

function nonoverlapping(
	left: { firstLine: number; lastLine: number },
	right: { firstLine: number; lastLine: number },
): boolean {
	return left.lastLine < right.firstLine || right.lastLine < left.firstLine;
}

export async function approvedAssertions(
	ports: CommandPorts,
	range: CiRange,
	files: ReadonlyArray<string>,
): Promise<Array<ApprovedAssertion>> {
	const candidates = files.filter((file) =>
		/^\.codictator\/tasks\/T-\d{4}\.json$/u.test(file),
	);
	if (candidates.length === 0) {
		return [];
	}
	const resolve = async (value: string): Promise<string | undefined> =>
		(
			await gitReviewObject(ports, [
				"rev-parse",
				"--verify",
				"--end-of-options",
				`${value}^{commit}`,
			])
		)?.trim();
	const [base, head] = await Promise.all([
		resolve(range.base),
		resolve(range.head),
	]);
	if (!isReviewObjectId(base) || !isReviewObjectId(head)) {
		return [];
	}
	const results: Array<ApprovedAssertion> = [];
	for (const taskPath of candidates) {
		results.push(...(await committedApproval(ports, { base, head }, taskPath)));
	}
	return results.filter((approval) =>
		results.every(
			(other) =>
				approval === other ||
				approval.path !== other.path ||
				(nonoverlapping(
					approval.replacement.before,
					other.replacement.before,
				) &&
					nonoverlapping(approval.replacement.after, other.replacement.after)),
		),
	);
}
