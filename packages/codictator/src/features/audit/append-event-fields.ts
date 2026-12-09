import type { Finding } from "../../kernel/index.ts";
import type { EventFinding, EventLogLine } from "./index.ts";

// §7.10 minus the fields the log owns (v, id, ts, now).
export type NewEvent = Omit<
	EventLogLine,
	"v" | "id" | "ts" | "now" | "findings"
> & {
	readonly ts?: string;
	readonly findings?: ReadonlyArray<Finding>;
};

// SPEC §7.10: findings on the line carry rule, path, line and code only.
function projectFinding(finding: Finding): EventFinding {
	return {
		ruleId: finding.ruleId,
		...(finding.path === undefined ? {} : { path: finding.path }),
		...(finding.line === undefined ? {} : { line: finding.line }),
		...(finding.code === undefined ? {} : { code: finding.code }),
	};
}

export function withOptionals(
	base: Record<string, unknown>,
	event: NewEvent,
	message: string | undefined,
): Record<string, unknown> {
	return {
		...base,
		...(event.harness === undefined ? {} : { harness: event.harness }),
		...(event.sessionId === undefined ? {} : { sessionId: event.sessionId }),
		...(event.reviewArgvHash === undefined
			? {}
			: { reviewArgvHash: event.reviewArgvHash }),
		...(event.writePathHashes === undefined
			? {}
			: { writePathHashes: event.writePathHashes }),
		...(event.taskId === undefined ? {} : { taskId: event.taskId }),
		...(event.decision === undefined ? {} : { decision: event.decision }),
		...(event.waivers === undefined ? {} : { waivers: event.waivers }),
		...(event.clockSkew === undefined ? {} : { clockSkew: event.clockSkew }),
		...(event.findings === undefined
			? {}
			: { findings: event.findings.map(projectFinding) }),
		...(message === undefined ? {} : { message }),
	};
}
