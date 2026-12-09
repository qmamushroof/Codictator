// SPEC §4.12.4: review rounds. Submit validates the findings file and
// verdicts it; resolve reports the still-open blockers and majors. Rounds
// bind the staged tree and the reviewer session on the task record.
import { parseArgs } from "node:util";
import { ENGINE_VERSION } from "../features/config/index.ts";
import {
	checkReview,
	isTaskId,
	type ReviewFindingsFile,
} from "../features/workflow/index.ts";
import type { Result } from "../kernel/index.ts";
import { ok } from "../kernel/index.ts";
import { submitAssertionReview } from "./assertion-review.ts";
import {
	type FindingsShape,
	findingsPath,
	loadFindingsShape,
} from "./review-findings-input.ts";
import type { CommandRequest } from "./shared.ts";
import {
	fail,
	loadRepoConfig,
	needTaskRoot,
	portsFor,
	printHuman,
	printJson,
	usageError,
} from "./shared.ts";
import { readTask, writeTask } from "./tasks.ts";

interface ReviewArgs {
	readonly file: string;
	readonly taskId: string | undefined;
	readonly session: string | undefined;
}

function parseReviewArgs(req: CommandRequest): ReviewArgs | undefined {
	try {
		const parsed = parseArgs({
			args: [...req.args.slice(1)],
			options: {
				file: { type: "string" },
				findings: { type: "string" },
				task: { type: "string" },
				session: { type: "string" },
			},
			allowPositionals: true,
		});
		if (parsed.positionals.length > 0) {
			return undefined;
		}
		const file = parsed.values.file ?? parsed.values.findings;
		if (
			!file ||
			(parsed.values.file !== undefined && parsed.values.findings !== undefined)
		) {
			return undefined;
		}
		return { file, taskId: parsed.values.task, session: parsed.values.session };
	} catch {
		return undefined;
	}
}

function printReviewVerdict(
	req: CommandRequest,
	sub: string,
	file: string,
	verdict: ReadonlyArray<{ ruleId: string; message: string }>,
	blockers: number,
): void {
	if (req.json) {
		printJson({ file, findings: verdict.length, blockers });
		return;
	}
	for (const finding of verdict) {
		printHuman(`${finding.ruleId}  ${finding.message}`, req.quiet);
	}
	if (verdict.length === 0) {
		printHuman(
			sub === "submit" ? "review submitted: pass" : "review resolved: clean",
			req.quiet,
		);
	}
}

async function submitReviewRound(
	root: string,
	taskId: string,
	shaped: FindingsShape,
	openBlockers: number,
	openMajors: number,
	now: string,
): Promise<void> {
	const task = await readTask(root, taskId);
	if (task === undefined) {
		return;
	}
	const rounds = task.reviews ?? [];
	await writeTask(root, {
		...task,
		reviews: [
			...rounds,
			{
				round: rounds.length + 1,
				tree: typeof shaped.tree === "string" ? shaped.tree : "unknown",
				reviewerSession:
					typeof shaped.reviewerSession === "string"
						? shaped.reviewerSession
						: "cli",
				identity: "observed",
				openBlockers,
				openMajors,
				acknowledgedExceptions: [],
				at: now,
			},
		],
	});
}

// SPEC §4.12.4: review rounds bind the staged tree and the reviewer
// session; submit validates the findings file and verdicts it, resolve
// reports the still-open blockers and majors.
export async function handleReview(
	req: CommandRequest,
): Promise<Result<number>> {
	const sub = req.args[0] ?? "";
	if (sub !== "submit" && sub !== "resolve") {
		return usageError(
			"usage: codictator review <submit|resolve> --file <path> [--task <T-####>]",
		);
	}
	const parsed = parseReviewArgs(req);
	if (parsed === undefined) {
		return usageError(
			"usage: codictator review <submit|resolve> --file <path> [--task <T-####>]",
		);
	}
	const root = await needTaskRoot(req);
	if (typeof root !== "string") {
		return root;
	}
	const shaped = await loadFindingsShape(req, root, parsed.file);
	if (!("version" in shaped)) {
		return shaped;
	}
	const ports = await portsFor(root);
	if (!ports.ok) {
		return fail(
			"CDX-E903",
			ports.error.message,
			ports.error.remediation,
			req.json,
		);
	}
	if (sub === "submit") {
		const task =
			parsed.taskId && isTaskId(parsed.taskId)
				? await readTask(root, parsed.taskId)
				: undefined;
		const structured =
			task?.integrityExceptions?.some((entry) => typeof entry !== "string") ===
			true;
		if (
			structured ||
			shaped.acknowledgedExceptions !== undefined ||
			shaped.receipt !== undefined
		) {
			if (
				!task ||
				!Array.isArray(shaped.findings) ||
				shaped.findings.some(
					(entry: unknown) => typeof entry !== "object" || entry === null,
				)
			) {
				return fail(
					"CDX-E607",
					"assertion review has no eligible task or findings",
					"Submit valid findings for the active task.",
					req.json,
				);
			}
			const { rawInput, ...input } = shaped;
			const result = await submitAssertionReview(
				req,
				ports.value,
				task,
				(await findingsPath(root, parsed.file)) ?? "",
				parsed.session,
				input as ReviewFindingsFile,
				rawInput,
			);
			if (result.ok) {
				printReviewVerdict(req, sub, parsed.file, [], 0);
			}
			return result;
		}
	}
	let configHash = "unknown";
	const configured = await loadRepoConfig(
		root,
		undefined,
		req.engineVersion ?? ENGINE_VERSION,
	);
	if (configured.ok) {
		configHash = configured.value.effective.configHash;
	}
	const verdict = await checkReview(
		{
			trigger: "pre-tool",
			scope: { files: [] },
			now: ports.value.clock.now(),
			configHash,
		},
		shaped as never,
		{},
	);
	const blockers = verdict.filter(
		(finding) =>
			finding.ruleId === "core/review-blockers" || finding.code === "CDX-E605",
	);
	printReviewVerdict(req, sub, parsed.file, verdict, blockers.length);
	if (
		parsed.taskId !== undefined &&
		sub === "submit" &&
		blockers.length === 0
	) {
		await submitReviewRound(
			root,
			parsed.taskId,
			shaped,
			0,
			0,
			ports.value.clock.now(),
		);
	}
	return verdict.length === 0 ? ok(0) : ok(1);
}
