import { strict as assert } from "node:assert";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { runNodeScript } from "../../support/cli-runner.ts";
import {
	packageRoot,
	srcMain,
	writeTreeFile,
} from "../../support/consumer-harness.ts";
import { findingIds } from "../../support/consumer-matrix.ts";
import {
	approve,
	EXCEPTION,
	FILE,
	fixture,
	ORIGINAL,
	REPLACEMENT,
	ROUND,
	RULE,
	recordHistory,
	TASK,
	TASK_ID,
	verify,
} from "./reviewed-assertion-fixture.ts";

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

test("[§4.12.4] Native assertion review uses matching shell evidence and rejects the author", async () => {
	const { repo, base } = fixture(REPLACEMENT, ["muse-code"]);
	try {
		const task = JSON.parse(
			readFileSync(path.join(repo.dir, TASK), "utf8"),
		) as {
			phase: string;
			integrityExceptions?: Array<unknown>;
		};
		const [declaration] = task.integrityExceptions ?? [];
		delete task.integrityExceptions;
		task.phase = "implementation";
		repo.writeFile(TASK, JSON.stringify(task));
		const declared = await srcMain(
			[
				"task",
				"assertion-exception",
				"--id",
				TASK_ID,
				"--base",
				base,
				"--entry",
				JSON.stringify(declaration),
			],
			repo.dir,
		);
		assert.equal(declared.code, 0, declared.stdout + declared.stderr);
		const authored = JSON.parse(
			readFileSync(path.join(repo.dir, TASK), "utf8"),
		) as typeof task;
		assert.deepEqual(authored.integrityExceptions, [declaration]);
		repo.writeFile(TASK, JSON.stringify({ ...authored, phase: "review" }));
		const args = ["review", "submit", "--findings", ROUND, "--task", TASK_ID];
		const tree = repo.git(["write-tree"]).trim();
		const input = {
			version: 1,
			findings: [],
			base,
			tree,
			acknowledgedExceptions: [EXCEPTION],
		};
		const setReviewer = (sessionId: string) =>
			writeTreeFile(
				repo,
				ROUND,
				JSON.stringify({ ...input, reviewerSession: sessionId }),
			);
		const hookEntry = pathToFileURL(
			path.join(packageRoot(), "src/cli/index.ts"),
		).href;
		const hookScript = `const { runHook } = await import(${JSON.stringify(hookEntry)}); process.exitCode = await runHook({argv: ["hook", "muse-code", "PreToolUse"], cwd: process.cwd()});`;
		const observe = (sessionId: string) =>
			runNodeScript({
				nodeArgs: ["--input-type=module", "-e", hookScript],
				cwd: repo.dir,
				timeoutMs: 15000,
				env: {},
				stdin: JSON.stringify({
					session_id: sessionId,
					cwd: repo.dir,
					hook_event_name: "PreToolUse",
					tool_name: "Bash",
					tool_input: { command: ["codictator", ...args].join(" ") },
				}),
			});
		setReviewer("reviewer");
		const unseen = await srcMain(args, repo.dir);
		assert.equal(unseen.code, 3, unseen.stdout + unseen.stderr);
		// Exercise author freshness independently of observation.
		setReviewer("implementer");
		const author = await observe("implementer");
		assert.equal(author.stdout.trim(), "{}", author.stdout + author.stderr);
		const sameSession = await srcMain(args, repo.dir);
		assert.match(sameSession.stdout + sameSession.stderr, /not fresh/);
		// The deliberately different argv avoids matching the prior event too.
		args[2] = "--file";
		setReviewer("reviewer");
		const fresh = await observe("reviewer");
		assert.equal(fresh.stdout.trim(), "{}", fresh.stdout + fresh.stderr);
		const review = await srcMain(args, repo.dir);
		assert.equal(review.code, 0, review.stdout + review.stderr);
		const receipt = JSON.parse(
			readFileSync(path.join(repo.dir, ROUND), "utf8"),
		) as { identity?: string };
		assert.equal(receipt.identity, "observed");
		recordHistory(repo);
		repo.commit("feat(setup): check completed result");
		const result = await verify(
			repo.dir,
			base,
			repo.git(["rev-parse", "HEAD"]).trim(),
		);
		assert.equal(findingIds(result).includes(RULE), false, result);
	} finally {
		repo.cleanup();
	}
});
