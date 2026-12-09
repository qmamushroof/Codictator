import path from "node:path";
import type { Result } from "../kernel/index.ts";
import { NodeFs, parseJson } from "../kernel/index.ts";
import type { CommandRequest } from "./shared.ts";
import { fail, readStateText } from "./shared.ts";

// SPEC §4.12.4: absolute --file inputs are canonicalized before the
// root-prefix comparison, so symlinked checkouts (macOS /var to
// /private/var, Windows SUBST drives) compare canonical against canonical.
// The root is already canonical via resolveRepoRoot; only the kernel
// touches node:fs (§10.3 item 3), so the input goes through NodeFs the same
// way the hook runtime's canonicalRoot does. Inputs that do not resolve
// keep their spelling and fail closed downstream as CDX-E607.
async function canonicalDir(dir: string): Promise<string> {
	const made = await NodeFs.create({ root: dir });
	if (!made.ok) {
		return dir;
	}
	const real = await made.value.realpath(".");
	if (!real.ok) {
		return dir;
	}
	return real.value;
}

export async function findingsPath(
	root: string,
	file: string,
): Promise<string | undefined> {
	if (!path.isAbsolute(file)) {
		return file;
	}
	const realRoot = await canonicalDir(root);
	const realFile = path.join(
		await canonicalDir(path.dirname(file)),
		path.basename(file),
	);
	const rel = path.relative(realRoot, realFile);
	if (
		rel === "" ||
		rel === ".." ||
		rel.startsWith(`..${path.sep}`) ||
		path.isAbsolute(rel)
	) {
		return undefined;
	}
	return rel.split(path.sep).join("/");
}

export interface FindingsShape {
	readonly version: 1;
	readonly findings: unknown;
	readonly tree?: unknown;
	readonly reviewerSession?: unknown;
	readonly base?: unknown;
	readonly acknowledgedExceptions?: unknown;
	readonly receipt?: unknown;
	readonly rawInput: string;
}

function validateFindingsFile(
	text: string,
	file: string,
	req: CommandRequest,
): FindingsShape | Result<number> {
	const parsedJson = parseJson(text);
	if (
		!parsedJson.ok ||
		typeof parsedJson.value !== "object" ||
		parsedJson.value === null
	) {
		return fail(
			"CDX-E607",
			`review findings file "${file}" is not JSON`,
			"Fix the file so it matches schema/review-findings.schema.json, then retry.",
			req.json,
		);
	}
	const shaped = parsedJson.value as {
		version?: unknown;
		findings?: unknown;
		tree?: unknown;
		reviewerSession?: unknown;
		base?: unknown;
		acknowledgedExceptions?: unknown;
		receipt?: unknown;
	};
	if (shaped.version !== 1 || !Array.isArray(shaped.findings)) {
		return fail(
			"CDX-E607",
			`review findings file "${file}" is invalid`,
			"Fix the file so it matches schema/review-findings.schema.json, then retry.",
			req.json,
		);
	}
	return {
		version: 1,
		findings: shaped.findings,
		tree: shaped.tree,
		reviewerSession: shaped.reviewerSession,
		base: shaped.base,
		acknowledgedExceptions: shaped.acknowledgedExceptions,
		receipt: shaped.receipt,
		rawInput: text,
	};
}

export async function loadFindingsShape(
	req: CommandRequest,
	root: string,
	file: string,
): Promise<FindingsShape | Result<number>> {
	const relative = await findingsPath(root, file);
	const loaded =
		relative === undefined ? undefined : await readStateText(root, relative);
	if (loaded === undefined) {
		return fail(
			"CDX-E607",
			`review findings file "${file}" unreadable`,
			"Point --file at the findings JSON, then retry.",
			req.json,
		);
	}
	return validateFindingsFile(loaded, file, req);
}
