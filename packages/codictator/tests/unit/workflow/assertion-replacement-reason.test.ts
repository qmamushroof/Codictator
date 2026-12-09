import assert from "node:assert/strict";
import test from "node:test";
import { assertionReplacementsOf } from "../../../src/features/workflow/index.ts";

test("[§4.10.4] assertion replacement requires a cited reason of at least 20 characters", () => {
	const replacement = {
		id: "IR-1",
		rule: "core/no-guard-removal",
		path: "src/example.ts",
		replacement: {
			before: {
				blob: "a".repeat(40),
				mode: "100644",
				firstLine: 1,
				lastLine: 1,
			},
			after: {
				blob: "b".repeat(40),
				mode: "100644",
				firstLine: 1,
				lastLine: 1,
			},
		},
	};
	assert.equal(
		assertionReplacementsOf([
			{ ...replacement, reason: "       §4.10.4       " },
		]),
		undefined,
	);
	assert.equal(
		assertionReplacementsOf([
			{ ...replacement, reason: "A long uncited reason for the replacement" },
		]),
		undefined,
	);
	const justified = { ...replacement, reason: "§4.10.4 xxxyyyzzzabc" };
	assert.equal(justified.reason.length, 20);
	assert.deepEqual(assertionReplacementsOf([justified]), [justified]);
});
