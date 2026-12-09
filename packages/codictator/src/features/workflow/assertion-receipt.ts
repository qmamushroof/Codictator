// SPEC §7.11: receipt shape and byte bounds. The consumer must also
// validate the round's authorization, metadata transitions and Git tree.
import {
	evidenceObject,
	isReviewBlobMode,
	isReviewObjectId,
	isReviewPath,
	type ReviewBlobMode,
} from "./assertion-replacement.ts";
import { isTaskId } from "./tasks.ts";

const MAX_SNAPSHOT_BYTES = 64 * 1024;
const MAX_BASE64_CHARS = Math.ceil(MAX_SNAPSHOT_BYTES / 3) * 4;

export interface AssertionReviewSnapshot {
	readonly path: string;
	readonly entry: {
		readonly mode: ReviewBlobMode;
		readonly bytes: string;
	} | null;
}

export interface AssertionReviewReceipt {
	readonly taskId: string;
	readonly round: number;
	readonly base: string;
	readonly tree: string;
	readonly snapshots: ReadonlyArray<AssertionReviewSnapshot>;
}

function snapshotEntryOf(
	value: unknown,
): AssertionReviewSnapshot["entry"] | undefined {
	if (value === null) {
		return null;
	}
	const entry = evidenceObject(value);
	if (entry === undefined || Object.keys(entry).length !== 2) {
		return undefined;
	}
	const { mode, bytes } = entry;
	if (
		!isReviewBlobMode(mode) ||
		typeof bytes !== "string" ||
		bytes.length > MAX_BASE64_CHARS
	) {
		return undefined;
	}
	const decoded = Buffer.from(bytes, "base64");
	if (
		decoded.length > MAX_SNAPSHOT_BYTES ||
		decoded.toString("base64") !== bytes
	) {
		return undefined;
	}
	return { mode, bytes };
}

function snapshotOf(value: unknown): AssertionReviewSnapshot | undefined {
	const snapshot = evidenceObject(value);
	if (snapshot === undefined || Object.keys(snapshot).length !== 2) {
		return undefined;
	}
	const { path, entry: entryValue } = snapshot;
	const entry = snapshotEntryOf(entryValue);
	return !isReviewPath(path) || entry === undefined
		? undefined
		: { path, entry };
}

export function assertionReviewReceiptOf(
	value: unknown,
): AssertionReviewReceipt | undefined {
	const receipt = evidenceObject(value);
	if (receipt === undefined || Object.keys(receipt).length !== 5) {
		return undefined;
	}
	const { taskId, round, base, tree, snapshots: items } = receipt;
	if (
		typeof taskId !== "string" ||
		!isTaskId(taskId) ||
		typeof round !== "number" ||
		!Number.isSafeInteger(round) ||
		round < 1 ||
		!isReviewObjectId(base) ||
		!isReviewObjectId(tree) ||
		!Array.isArray(items) ||
		items.length < 1 ||
		items.length > 3
	) {
		return undefined;
	}
	const snapshots: Array<AssertionReviewSnapshot> = [];
	const paths = new Set<string>();
	for (const item of items as ReadonlyArray<unknown>) {
		const snapshot = snapshotOf(item);
		if (snapshot === undefined || paths.has(snapshot.path)) {
			return undefined;
		}
		paths.add(snapshot.path);
		snapshots.push(snapshot);
	}
	return { taskId, round, base, tree, snapshots };
}
