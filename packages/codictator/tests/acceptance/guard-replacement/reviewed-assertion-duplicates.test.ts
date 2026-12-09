import { strict as assert } from "node:assert";
import test from "node:test";
import { findingIds } from "../../support/consumer-matrix.ts";
import {
	approve,
	fixture,
	ORIGINAL,
	REPLACEMENT,
	RULE,
	verify,
} from "./reviewed-assertion-fixture.ts";

function otherCheck(source: string): string {
	return source.replace("function check()", "function another()");
}

test("[§4.10 EC-16] An approved replacement leaves an unchanged duplicate available", async () => {
	const duplicate = otherCheck(ORIGINAL);
	const { repo, base } = fixture(
		REPLACEMENT + duplicate,
		[],
		ORIGINAL + duplicate,
	);
	try {
		await approve(repo, base);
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

test("[§4.10 EC-17] An approved replacement cannot match a removed duplicate", async () => {
	const duplicate = otherCheck(REPLACEMENT);
	const weakened = duplicate.replace(
		'\tassert.equal(setupResult.status, "complete");\n',
		"",
	);
	const { repo, base } = fixture(
		REPLACEMENT + weakened,
		[],
		ORIGINAL + duplicate,
	);
	try {
		await approve(repo, base);
		repo.commit("feat(setup): check completed result");
		const result = await verify(
			repo.dir,
			base,
			repo.git(["rev-parse", "HEAD"]).trim(),
		);
		assert.ok(findingIds(result).includes(RULE), result);
		assert.match(result, /guard removed[^\n]+assert\.equal[^\n]+complete/);
	} finally {
		repo.cleanup();
	}
});
