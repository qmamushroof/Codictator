// SPEC §4.10.4 and §7.11: declarations identify exact inclusive ranges
// in two regular Git blobs. Shape checking does not authorize a change.
export type ReviewBlobMode = "100644" | "100755";

export interface AssertionRange {
	readonly blob: string;
	readonly mode: ReviewBlobMode;
	readonly firstLine: number;
	readonly lastLine: number;
}

export type AssertionReplacementException = {
	readonly id: string;
	readonly rule: "core/no-guard-removal";
	readonly path: string;
	readonly reason: string;
	readonly replacement: {
		readonly before: AssertionRange;
		readonly after: AssertionRange;
	};
};

export type IntegrityException = string | AssertionReplacementException;

export function integrityExceptionId(exception: IntegrityException): string {
	return typeof exception === "string" ? exception : exception.id;
}

export function evidenceObject(
	value: unknown,
): Record<string, unknown> | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;
}

export function isReviewObjectId(value: unknown): value is string {
	return (
		typeof value === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value)
	);
}

export function isReviewBlobMode(value: unknown): value is ReviewBlobMode {
	return value === "100644" || value === "100755";
}

export function isReviewPath(value: unknown): value is string {
	return (
		typeof value === "string" &&
		!/[\\:]/u.test(value) &&
		![...value].some(
			(char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
		) &&
		value
			.split("/")
			.every(
				(segment) =>
					segment !== "" &&
					segment !== "." &&
					segment !== ".." &&
					segment.toLowerCase() !== ".git",
			)
	);
}

function isLineNumber(value: unknown): value is number {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

function assertionRangeOf(value: unknown): AssertionRange | undefined {
	const range = evidenceObject(value);
	if (range === undefined || Object.keys(range).length !== 4) {
		return undefined;
	}
	const { blob, mode, firstLine, lastLine } = range;
	if (
		!isReviewObjectId(blob) ||
		!isReviewBlobMode(mode) ||
		!isLineNumber(firstLine) ||
		!isLineNumber(lastLine) ||
		lastLine < firstLine
	) {
		return undefined;
	}
	return { blob, mode, firstLine, lastLine };
}

function isCitedReason(value: unknown): value is string {
	return (
		typeof value === "string" &&
		value.trim().length >= 20 &&
		/§\s*\d+(?:\.\d+)*/u.test(value)
	);
}

function assertionReplacementOf(
	value: unknown,
): AssertionReplacementException | undefined {
	const exception = evidenceObject(value);
	if (exception === undefined || Object.keys(exception).length !== 5) {
		return undefined;
	}
	const { id, rule, path, reason, replacement } = exception;
	const pair = evidenceObject(replacement);
	if (
		typeof id !== "string" ||
		id.trim() === "" ||
		rule !== "core/no-guard-removal" ||
		!isReviewPath(path) ||
		!isCitedReason(reason) ||
		pair === undefined ||
		Object.keys(pair).length !== 2
	) {
		return undefined;
	}
	const { before: beforeValue, after: afterValue } = pair;
	const before = assertionRangeOf(beforeValue);
	const after = assertionRangeOf(afterValue);
	if (
		before === undefined ||
		after === undefined ||
		before.blob === after.blob
	) {
		return undefined;
	}
	return { id, rule, path, reason, replacement: { before, after } };
}

// Legacy records store only string IDs. They remain usable by review
// gates, but cannot authorize a precise assertion replacement.
export function assertionReplacementsOf(
	value: unknown,
): Array<AssertionReplacementException> | undefined {
	if (!Array.isArray(value)) {
		return undefined;
	}
	const replacements: Array<AssertionReplacementException> = [];
	const ids = new Set<string>();
	for (const entry of value as ReadonlyArray<unknown>) {
		const replacement = assertionReplacementOf(entry);
		const id = typeof entry === "string" ? entry : replacement?.id;
		if (id === undefined || id.trim() === "" || ids.has(id)) {
			return undefined;
		}
		ids.add(id);
		if (replacement !== undefined) {
			replacements.push(replacement);
		}
	}
	return replacements;
}

// The assertion scanner treats escapes as part of the quoted argument.
function quotedEnd(text: string, start: number, quote: string): number {
	for (let at = start + 1; at < text.length; at += 1) {
		if (text[at] === "\\") {
			at += 1;
		} else if (text[at] === quote) {
			return at;
		}
	}
	return text.length;
}

function assertionEnd(text: string, start: number): number | undefined {
	let depth = 1;
	for (let at = start; at < text.length; at += 1) {
		const char = text[at] ?? "";
		if (char === '"' || char === "'") {
			at = quotedEnd(text, at, char);
		} else if (char === "(") {
			depth += 1;
		} else if (char === ")") {
			depth -= 1;
			if (depth === 0) {
				return at;
			}
		} else if (/[/`;{}]/u.test(char)) {
			return undefined;
		}
	}
	return undefined;
}

// Accept a single direct assertion call. Ambiguous lexical forms could
// let one approved range cover another statement.
export function singleAssertionText(source: string): string | undefined {
	const text = source.trim();
	const opening = /^assert(?:\.[a-zA-Z_$][\w$]*)?\s*\(/u.exec(text);
	if (!opening || /\bthrow\s|\.parse\(/u.test(text)) {
		return undefined;
	}
	const end = assertionEnd(text, opening[0].length);
	return end !== undefined && /^;?$/u.test(text.slice(end + 1).trim())
		? text
		: undefined;
}
