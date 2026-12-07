import { strict as assert } from "node:assert";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { srcMain, writeTreeFile } from "../../support/consumer-harness.ts";
import { findingIds } from "../../support/consumer-matrix.ts";
import { createTempRepo, type TempRepo } from "../../support/temp-repo.ts";

const FILE = "tests/setup-result.test.ts";
const TASK_ID = "T-0001";
const TASK = `.codictator/tasks/${TASK_ID}.json`;
const ROUND = `.codictator/reviews/${TASK_ID}-r1.json`;
const HISTORY = "docs/HISTORY/2026-01-01.md";
const RULE = "core/no-guard-removal";
const EXCEPTION = "replace-setup-result";
const ORIGINAL = `function check() {
	assert.equal(setupResult.status, "pending");
	assert.ok(setupResult.ready);
}
`;
const REPLACEMENT = ORIGINAL.replace('"pending"', '"complete"');

function entry(repo: TempRepo, revision: string, firstLine: number) {
	return {
		blob: repo.git(["rev-parse", `${revision}:${FILE}`]).trim(),
		mode: "100644",
		firstLine,
		lastLine: firstLine,
	};
}

function fixture(replacement: string) {
	const repo = createTempRepo({
		".codictator/config.json": JSON.stringify({
			version: 1,
			codictator: "unknown",
			packs: [{ id: "typescript" }],
			harnesses: [],
		}),
		[FILE]: ORIGINAL,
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

async function approve(repo: TempRepo, base: string): Promise<string> {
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
	return tree;
}

async function verify(directory: string, base: string, head: string) {
	const verdict = await srcMain(
		["--json", "ci", "verify", "--base", base, "--head", head],
		directory,
	);
	assert.match(verdict.stdout, /"findings"/, verdict.stderr);
	return verdict.stdout;
}

test("[§4.10 EC-16] L4 accepts a reviewed assertion replacement from a fresh clone", async () => {
	const { repo, base } = fixture(REPLACEMENT);
	const scratch = mkdtempSync(path.join(tmpdir(), "guard-review-"));
	try {
		const tree = await approve(repo, base);
		repo.commit("feat(setup): check completed result");
		const clone = path.join(scratch, "clone");
		execFileSync("git", ["clone", "--quiet", "--no-local", repo.dir, clone]);
		assert.notEqual(
			spawnSync("git", ["cat-file", "-e", tree], { cwd: clone }).status,
			0,
			"The fresh clone must not have the pre-review tree",
		);
		const result = await verify(
			clone,
			base,
			repo.git(["rev-parse", "HEAD"]).trim(),
		);
		assert.equal(findingIds(result).includes(RULE), false, result);

		repo.writeFile(FILE, REPLACEMENT.replace('"complete"', '"unexpected"'));
		repo.commit("feat(setup): edit assertion again after review");
		const stale = await verify(
			repo.dir,
			base,
			repo.git(["rev-parse", "HEAD"]).trim(),
		);
		assert.ok(findingIds(stale).includes(RULE), stale);
	} finally {
		rmSync(scratch, { recursive: true, force: true });
		repo.cleanup();
	}
});

test("[§4.10 EC-17] L4 blocks the same replacement without a matching review receipt", async () => {
	const { repo, base } = fixture(REPLACEMENT);
	try {
		repo.commit("feat(setup): replace assertion without approval");
		const result = await verify(
			repo.dir,
			base,
			repo.git(["rev-parse", "HEAD"]).trim(),
		);
		assert.ok(findingIds(result).includes(RULE), result);
	} finally {
		repo.cleanup();
	}
});

test("[§4.10 EC-17] L4 still reports another guard removal in the reviewed function", async () => {
	const { repo, base } = fixture(
		REPLACEMENT.replace("\tassert.ok(setupResult.ready);\n", ""),
	);
	try {
		await approve(repo, base);
		repo.commit("feat(setup): check completed result");
		const head = repo.git(["rev-parse", "HEAD"]).trim();
		writeFileSync(path.join(repo.dir, FILE), ORIGINAL, "utf8");
		const result = await verify(repo.dir, base, head);
		assert.ok(findingIds(result).includes(RULE), result);
		assert.match(result, /guard removed[^\n]+assert\.ok\(setupResult\.ready\)/);
		assert.doesNotMatch(result, /guard removed[^\n]+assert\.equal/);
	} finally {
		repo.cleanup();
	}
});

test("[§4.10 EC-17] L4 rejects an unapproved committed replacement despite a restored worktree", async () => {
	const { repo, base } = fixture(REPLACEMENT);
	try {
		repo.commit("feat(setup): replace assertion without approval");
		const head = repo.git(["rev-parse", "HEAD"]).trim();
		writeFileSync(path.join(repo.dir, FILE), ORIGINAL, "utf8");
		const result = await verify(repo.dir, base, head);
		assert.ok(findingIds(result).includes(RULE), result);
	} finally {
		repo.cleanup();
	}
});
