import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import path from "node:path";
import { srcMain, writeTreeFile } from "../../support/consumer-harness.ts";
import { createTempRepo, type TempRepo } from "../../support/temp-repo.ts";

export const FILE = "tests/setup-result.test.ts";
export const TASK_ID = "T-0001";
export const TASK = `.codictator/tasks/${TASK_ID}.json`;
export const ROUND = `.codictator/reviews/${TASK_ID}-r1.json`;
const HISTORY = "docs/HISTORY/2026-01-01.md";
export const RULE = "core/no-guard-removal";
export const EXCEPTION = "replace-setup-result";
export const ORIGINAL = `function check() {
	assert.equal(setupResult.status, "pending");
	assert.ok(setupResult.ready);
}
`;
export const REPLACEMENT = ORIGINAL.replace('"pending"', '"complete"');

function entry(repo: TempRepo, revision: string, firstLine: number) {
	return {
		blob: repo.git(["rev-parse", `${revision}:${FILE}`]).trim(),
		mode: "100644",
		firstLine,
		lastLine: firstLine,
	};
}

export function fixture(
	replacement: string,
	harnesses: ReadonlyArray<string> = [],
	original = ORIGINAL,
) {
	const repo = createTempRepo({
		".codictator/config.json": JSON.stringify({
			version: 1,
			codictator: "unknown",
			packs: [{ id: "typescript" }],
			harnesses,
		}),
		".gitignore": ".codictator/state/\n.codictator/cache/\n",
		[FILE]: original,
	});
	const base = repo.git(["rev-parse", "HEAD"]).trim();
	repo.git(["update-ref", "refs/remotes/origin/main", base]);
	repo.git(["switch", "-c", "feature/setup-result"]);
	repo.writeFile(FILE, replacement);
	repo.writeFile(
		TASK,
		JSON.stringify({
			version: 1,
			id: TASK_ID,
			type: "feature",
			title: "Check the completed setup result",
			branch: "feature/setup-result",
			phase: "review",
			phases: [],
			spec: ["§4.19.6"],
			acceptanceCriteria: ["The setup result shows completion"],
			files: { allow: [FILE, HISTORY, ROUND] },
			authorSessions: ["implementer"],
			integrityExceptions: [
				{
					id: EXCEPTION,
					rule: RULE,
					path: FILE,
					reason: "SPEC §4.19.6 requires the completed setup result.",
					replacement: {
						before: entry(repo, base, 2),
						after: entry(repo, "", 2),
					},
				},
			],
		}),
	);
	return { repo, base };
}

export async function approve(repo: TempRepo, base: string): Promise<string> {
	const tree = repo.git(["write-tree"]).trim();
	// Like a real review, the input is untracked until the command has
	// bound the review and written the receipt.
	writeTreeFile(
		repo,
		ROUND,
		JSON.stringify({
			version: 1,
			findings: [],
			tree,
			base,
			reviewerSession: "reviewer",
			acknowledgedExceptions: [EXCEPTION],
		}),
	);
	const review = await srcMain(
		[
			"review",
			"submit",
			"--file",
			ROUND,
			"--task",
			TASK_ID,
			"--session",
			"reviewer",
		],
		repo.dir,
	);
	assert.equal(review.code, 0, review.stdout + review.stderr);
	const finalRound = JSON.parse(
		readFileSync(path.join(repo.dir, ROUND), "utf8"),
	) as { receipt?: { taskId?: string; base?: string; tree?: string } };
	assert.equal(finalRound.receipt?.taskId, TASK_ID);
	assert.equal(finalRound.receipt?.base, base);
	assert.equal(finalRound.receipt?.tree, tree);

	recordHistory(repo);
	return tree;
}

export function recordHistory(repo: TempRepo): void {
	repo.writeFile(
		HISTORY,
		`# History — 2026-01-01

## 2026-01-01 · feat(setup): check completed result

- **Kind:** code
- **Task:** ${TASK_ID}
- **Why:** The setup result reports completion.
- **What went wrong:** Nothing.
- **Trade-offs:** None.
- **Lessons:** Verify the result at the command boundary.
`,
	);
}

export async function verify(directory: string, base: string, head: string) {
	const verdict = await srcMain(
		["--json", "ci", "verify", "--base", base, "--head", head],
		directory,
	);
	assert.match(verdict.stdout, /"findings"/, verdict.stderr);
	return verdict.stdout;
}
