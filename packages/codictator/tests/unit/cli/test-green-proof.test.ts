import { strict as assert } from "node:assert";
import test from "node:test";
import { handleTestCmd } from "../../../src/cli/proofs-test.ts";
import type { CommandRequest } from "../../../src/cli/shared.ts";
import { handleTask } from "../../../src/cli/task-advance.ts";
import { readTask } from "../../../src/cli/tasks.ts";
import { createTempRepo } from "../../support/temp-repo.ts";

test("[§4.10.2] test green records the staged validation tree before commit", async () => {
	const repo = createTempRepo({ "README.md": "base" });
	try {
		const request: CommandRequest = {
			args: ["new", "--type", "feature", "--title", "proof target"],
			json: false,
			quiet: true,
			cwd: repo.dir,
			nodeVersion: undefined,
			stdinText: undefined,
		};
		assert.deepEqual(await handleTask(request), { ok: true, value: 0 });
		const headTree = repo.git(["rev-parse", "HEAD^{tree}"]).trim();
		repo.writeFile("README.md", "staged candidate");
		const stagedTree = repo.git(["write-tree"]).trim();
		assert.notEqual(stagedTree, headTree);

		const ran = await handleTestCmd({
			...request,
			args: ["green", "--task", "T-0001", "some test"],
		});
		assert.deepEqual(ran, { ok: true, value: 0 });
		const task = await readTask(repo.dir, "T-0001");
		assert.equal(task?.greenProof?.tree, stagedTree);
	} finally {
		repo.cleanup();
	}
});
