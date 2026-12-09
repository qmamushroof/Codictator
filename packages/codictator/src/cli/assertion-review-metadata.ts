// SPEC §4.12.4: restore only reviewed metadata bound to validated transitions.
import type {
	AssertionReviewReceipt,
	AssertionReviewSnapshot,
	ReviewRound,
	TaskRecord,
} from "../features/workflow/index.ts";
import { plannedMetadata, reviewedEntry } from "./assertion-review-git.ts";
import {
	historyTransition,
	validBugTransition,
	validTaskTransition,
} from "./assertion-review-transitions.ts";
import { reconstructReviewTree } from "./assertion-review-tree.ts";
import type { CommandPorts } from "./shared.ts";

function decoded(
	snapshot: AssertionReviewSnapshot | undefined,
): string | undefined {
	if (!snapshot?.entry) {
		return undefined;
	}
	const { bytes } = snapshot.entry;
	const text = Buffer.from(bytes, "base64").toString("utf8");
	return Buffer.from(text, "utf8").toString("base64") === bytes
		? text
		: undefined;
}

export async function metadataMatches(
	ports: CommandPorts,
	head: string,
	task: TaskRecord,
	round: ReviewRound,
	receipt: AssertionReviewReceipt,
	taskPath: string,
	receiptPath: string,
): Promise<TaskRecord | undefined> {
	const planned = plannedMetadata(task, taskPath);
	const [taskFile, history, bug] = planned ?? [];
	const snapshots = new Map(
		receipt.snapshots.map((snapshot) => [snapshot.path, snapshot]),
	);
	if (
		!planned ||
		!taskFile ||
		!history ||
		snapshots.size !== planned.length ||
		!planned.every((file) => snapshots.has(file))
	) {
		return undefined;
	}
	const restores = new Map<string, { mode: string; bytes: Buffer } | null>([
		[receiptPath, null],
	]);
	for (const [file, snapshot] of snapshots) {
		const after = await reviewedEntry(ports, head, file);
		if (
			!after ||
			(snapshot.entry &&
				(after.mode !== snapshot.entry.mode || decoded(snapshot) === undefined))
		) {
			return undefined;
		}
		restores.set(
			file,
			snapshot.entry && {
				mode: snapshot.entry.mode,
				bytes: Buffer.from(snapshot.entry.bytes, "base64"),
			},
		);
	}
	const beforeTask = decoded(snapshots.get(taskFile));
	const prior =
		beforeTask === undefined
			? undefined
			: validTaskTransition(beforeTask, task, round);
	const afterHistory = await reviewedEntry(ports, head, history);
	const entry =
		afterHistory &&
		historyTransition(
			decoded(snapshots.get(history)),
			afterHistory.text,
			history,
			task.id,
		);
	if (!prior || !entry) {
		return undefined;
	}
	if (bug !== undefined) {
		const beforeBug = decoded(snapshots.get(bug));
		const afterBug = await reviewedEntry(ports, head, bug);
		if (
			!entry.bug ||
			beforeBug === undefined ||
			!afterBug ||
			!validBugTransition(beforeBug, afterBug.text, bug, task.id, entry.bug)
		) {
			return undefined;
		}
	}
	return (await reconstructReviewTree(ports, head, restores)) === receipt.tree
		? prior
		: undefined;
}
