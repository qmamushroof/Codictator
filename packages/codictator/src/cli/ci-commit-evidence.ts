import { checkCommitTrailers } from "../features/integrity/index.ts";
import type { Finding, Result } from "../kernel/index.ts";
import { ok } from "../kernel/index.ts";
import { rangeHistoryFindings } from "./ci-history.ts";
import { type CiRange, rangeCommits } from "./ci-range.ts";
import type { CommandPorts } from "./shared.ts";

// SPEC §4.14.2 and §4.9.3: check each commit's trail and history.
// An already blocked range still reports its
// unavailable trailer evidence with the rest of the findings.
export async function checkRangeCommitEvidence(
	ports: CommandPorts,
	range: CiRange,
	trailerExempt: ReadonlyArray<string>,
	rangeBlocked: boolean,
): Promise<Result<ReadonlyArray<Finding>>> {
	const commits = await rangeCommits(ports, range.base, range.head);
	if (!commits.ok && !rangeBlocked) {
		return commits;
	}
	const trailered = commits.ok
		? [
				...checkCommitTrailers(commits.value, trailerExempt),
				...(await rangeHistoryFindings(ports, commits.value)),
			]
		: [
				{
					ruleId: "core/no-bypass",
					code: commits.error.code,
					message: commits.error.message,
					remediation: commits.error.remediation,
				},
			];
	return ok(trailered);
}
