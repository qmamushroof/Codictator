// SPEC §4.12.4: a native shell event supplies observed review identity.
import { readEvents } from "../features/audit/index.ts";
import {
	reviewArgvHash,
	sha256Text,
	UNKNOWN_WRITE_PATH_HASH,
} from "../kernel/index.ts";
import {
	configuredReviewHarnesses,
	gitReviewObject,
} from "./assertion-review-git.ts";
import type { CommandPorts, CommandRequest } from "./shared.ts";

export async function assertionReviewerIdentity(
	req: CommandRequest,
	ports: CommandPorts,
	tree: string,
	reviewer: string,
	declared: string | undefined,
): Promise<"observed" | "declared" | undefined> {
	const harnesses = await configuredReviewHarnesses(ports, tree);
	if (!harnesses) {
		return undefined;
	}
	if (harnesses.every((harness) => harness === "universal")) {
		return declared === reviewer ? "declared" : undefined;
	}
	const hash = req.argv && reviewArgvHash(req.argv);
	if (!hash || declared !== undefined) {
		return undefined;
	}
	const audit = await readEvents(ports, ".");
	if (!audit.ok) {
		return undefined;
	}
	const now = Date.parse(ports.clock.now());
	const matches = audit.value.events.filter((event) => {
		const elapsed = now - Date.parse(event.now);
		return (
			event.kind === "verdict" &&
			event.trigger === "pre-tool" &&
			event.decision === "allow" &&
			event.layer === "L1" &&
			event.reviewArgvHash === hash &&
			typeof event.harness === "string" &&
			event.harness !== "universal" &&
			harnesses.includes(event.harness) &&
			elapsed >= 0 &&
			elapsed <= 10000
		);
	});
	return matches.length === 1 && matches[0]?.sessionId === reviewer
		? "observed"
		: undefined;
}

// Use allowed pre-tool write proposals as conservative author evidence;
// a failed edit can disqualify a reviewer but cannot confer approval.
export async function observedAssertionAuthors(
	ports: CommandPorts,
	base: string,
	tree: string,
	since: string | undefined,
): Promise<ReadonlyArray<string> | undefined> {
	const changed = await gitReviewObject(ports, [
		"diff",
		"--name-only",
		"-z",
		base,
		tree,
		"--",
	]);
	const log = await readEvents(ports, ".");
	if (changed === undefined || !log.ok) {
		return undefined;
	}
	const hashes = new Set(changed.split("\0").filter(Boolean).map(sha256Text));
	const cutoff = since === undefined ? 0 : Date.parse(since);
	return [
		...new Set(
			log.value.events
				.filter(
					(event) =>
						event.kind === "verdict" &&
						event.trigger === "pre-tool" &&
						event.layer === "L1" &&
						event.decision === "allow" &&
						Date.parse(event.now) >= cutoff &&
						typeof event.sessionId === "string" &&
						Array.isArray(event.writePathHashes) &&
						event.writePathHashes.some(
							(hash) => hashes.has(hash) || hash === UNKNOWN_WRITE_PATH_HASH,
						),
				)
				.flatMap(({ sessionId }) => (sessionId ? [sessionId] : [])),
		),
	].sort();
}
