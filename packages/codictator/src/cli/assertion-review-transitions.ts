// SPEC §4.12.4: the only paths that may change after the review.
import {
	addedHistoryEntries,
	checkBugRowsImmutable,
	checkHistoryAppendOnly,
	checkHistoryEntryComplete,
	type HistoryEntry,
	parseBugFile,
	parseHistoryEntries,
} from "../features/records/index.ts";
import type { ReviewRound, TaskRecord } from "../features/workflow/index.ts";
import { parseJson, stableStringify } from "../kernel/index.ts";

function taskBody(task: TaskRecord): unknown {
	const { phase, phases, reviews, historyStaged, bugRowUpdated, ...body } =
		task;
	return body;
}

export function validTaskTransition(
	before: string,
	after: TaskRecord,
	last: ReviewRound,
): TaskRecord | undefined {
	const parsed = parseJson(before);
	if (!parsed.ok || !parsed.value || typeof parsed.value !== "object") {
		return undefined;
	}
	const prior = parsed.value as TaskRecord;
	if (
		prior.phase !== "review" ||
		!Array.isArray(prior.phases) ||
		!Array.isArray(after.phases) ||
		!Array.isArray(after.reviews) ||
		(prior.reviews !== undefined && !Array.isArray(prior.reviews)) ||
		stableStringify(taskBody(prior)) !== stableStringify(taskBody(after))
	) {
		return undefined;
	}
	const priorRounds = prior.reviews ?? [];
	const suffix = after.phases.slice(prior.phases.length);
	const stages = suffix.map((step) => step?.name).join(",");
	if (
		stableStringify(after.phases.slice(0, prior.phases.length)) !==
			stableStringify(prior.phases) ||
		!["", "record", "record,integrate"].includes(stages) ||
		after.phase !== (suffix.at(-1)?.name ?? "review") ||
		[after.historyStaged, after.bugRowUpdated].some(
			(flag) => flag !== undefined && flag !== true,
		) ||
		after.reviews.length !== priorRounds.length + 1 ||
		last.round !== after.reviews.length ||
		stableStringify(after.reviews.slice(0, -1)) !== stableStringify(priorRounds)
	) {
		return undefined;
	}
	return prior;
}

export function historyTransition(
	prior: string | undefined,
	head: string,
	file: string,
	taskId: string,
): HistoryEntry | undefined {
	const added = addedHistoryEntries(head, prior);
	const entry = added[0];
	if (
		added.length !== 1 ||
		!entry ||
		entry.task !== taskId ||
		entry.kind !== "code" ||
		parseHistoryEntries(head).errors.length !== 0 ||
		checkHistoryEntryComplete(entry, file).length !== 0 ||
		(prior !== undefined &&
			checkHistoryAppendOnly(prior, head, file).length !== 0)
	) {
		return undefined;
	}
	return entry;
}

export function validBugTransition(
	prior: string,
	head: string,
	file: string,
	taskId: string,
	bug: string,
): boolean {
	const before = parseBugFile(prior);
	const after = parseBugFile(head);
	if (
		!before.file ||
		!after.file ||
		before.errors.length > 0 ||
		after.errors.length > 0 ||
		checkBugRowsImmutable(before.file.rows, after.file.rows, file).length !== 0
	) {
		return false;
	}
	const priorRow = before.file.rows.find((row) => row.id === bug);
	const headRow = after.file.rows.find((row) => row.id === bug);
	const unchanged = (text: string): string =>
		text
			.split("\n")
			.filter((line) => !line.trimStart().startsWith(`| ${bug} |`))
			.join("\n");
	return (
		priorRow?.status === "open" &&
		headRow?.status === "fixed" &&
		headRow.fix.startsWith(`${taskId}, `) &&
		unchanged(prior) === unchanged(head)
	);
}
