import type { Scope } from "../../kernel/index.ts";
import {
	observedReviewArgvHash,
	sha256Text,
	UNKNOWN_WRITE_PATH_HASH,
} from "../../kernel/index.ts";
import type { HookEvent } from "./contract.ts";

// Only digests of review argv and author write paths reach the audit log.
export function hookReviewEvidence(
	event: HookEvent,
	scope: Scope,
): {
	readonly reviewArgvHash?: string;
	readonly writePathHashes?: ReadonlyArray<string>;
} {
	const writePaths =
		event.trigger === "pre-tool" && scope.toolAccess === "write"
			? (scope.proposedPaths ?? [])
			: [];
	const writePathHashes =
		writePaths.length > 128
			? [UNKNOWN_WRITE_PATH_HASH]
			: writePaths.map(sha256Text);
	const reviewArgvHash =
		event.trigger === "pre-tool" && event.tool?.kind === "shell"
			? observedReviewArgvHash(event.tool.command ?? "")
			: undefined;
	return {
		...(reviewArgvHash === undefined ? {} : { reviewArgvHash }),
		...(writePathHashes.length > 0 ? { writePathHashes } : {}),
	};
}
