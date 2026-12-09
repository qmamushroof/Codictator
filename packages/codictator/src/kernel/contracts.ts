// SPEC §3.3 shared vocabulary: the verdict contract (triggers, findings,
// enforcers) and the pack data model (§7.3). Every feature consumes these
// types, so they live in the kernel — the one module §3.3 lets every other
// import — instead of forcing feature-to-feature type imports (SPEC §4.11
// EC-4: type imports are edges). engine/index.ts and packs/index.ts
// re-export them, so existing importers keep working.
export type Instant = string;

export const TRIGGERS = [
	"pre-tool",
	"post-tool",
	"prompt",
	"startup",
	"compact",
	"review",
	"scheduled",
] as const;

export type Trigger = (typeof TRIGGERS)[number];

export interface CheckContext {
	readonly trigger: Trigger;
	readonly scope: Scope;
	readonly now: Instant;
	readonly configHash: string;
}

export interface Scope {
	readonly files: ReadonlyArray<string>;
	readonly sessionId?: string;
	// SPEC §4.3.2 + §4.7: the L1 hook scope is the one tool call, not the
	// disk tree. The hook runtime threads the proposed write content and
	// the shell command text here, plus the lexical write/read targets
	// (tool file paths and shell redirection targets, relativized against
	// the repo root); L1 enforcers judge them alongside the disk files,
	// while L3/L4 scopes leave them unset and read the disk. Targets are
	// lexical only and are never read from disk.
	readonly proposedContent?: string;
	readonly shellCommand?: string;
	readonly proposedPaths?: ReadonlyArray<string>;
	// SPEC §4.10.4 + §4.15.1: the L4 range base commit. Integrity checks
	// compare base and head of the changed files; only ci verify sets it,
	// so the range judges stay out of the L1–L3 legs.
	readonly base?: string;
	readonly head?: string;
	readonly approvedAssertionRanges?: ReadonlyArray<{
		readonly path: string;
		readonly firstLine: number;
		readonly lastLine: number;
		readonly headFirstLine: number;
		readonly headLastLine: number;
	}>;
	// SPEC §4.12.3: the scope is the whole tracked tree (verify --all, the
	// bare verify), not a change. It has no diff, so per-task write-plan
	// judgement has nothing to judge; staged, range and hook scopes leave
	// it unset.
	readonly wholeTree?: boolean;
	// True when proposedContent is the complete file after the tool call
	// (a whole-file write), unset for an edit fragment or a non-L1 scope.
	// Whole-document rules judge it only when true.
	readonly proposedContentWhole?: boolean;
	// SPEC §4.12.3 L1: "A write is blocked" — the tool call's access kind,
	// so live-write gates skip read-only calls while read guards (secret
	// reads) still judge their targets. Unset outside the L1 hook scope.
	readonly toolAccess?: "read" | "write";
	// SPEC §4.6.5 + §7.8: the targets of this read call that the session's
	// read cache already holds unchanged, each with the call number of the
	// earlier read. The hook entry loads the cache and judges the repeat;
	// absent without a session id or on any non-read call.
	readonly repeatReads?: ReadonlyArray<{
		readonly path: string;
		readonly call: number;
	}>;
}

export interface Finding {
	readonly ruleId: string;
	readonly path?: string;
	readonly line?: number;
	readonly code?: string;
	readonly message: string;
	readonly remediation: string;
}

export type Decision = "allow" | "advise" | "block" | "escalate";

// SPEC §3.4: rules are data; enforcers plug in through the registry so the
// engine never grows per family. The enforcer carries the rule's identity
// (id), its triggers (kinds) and its check; scope globs and params arrive
// with the pack rule model (phase 5).
export interface Enforcer {
	readonly id: string;
	readonly kinds: ReadonlyArray<Trigger>;
	readonly budgetMs: number;
	readonly check: (
		ctx: CheckContext,
		params: Readonly<Record<string, unknown>>,
	) => Promise<Array<Finding>>;
}

export interface PackRuleParam {
	readonly type: "integer" | "number" | "string[]";
	// SPEC §7.3: the pack default; self-test (§4.4.4 EC) checks it sits
	// within bound along the stricter direction.
	readonly default: unknown;
	readonly bound: unknown;
	readonly stricter: "lower" | "higher" | "subset" | "superset" | "policy";
	readonly min?: number;
	readonly max?: number;
}

export interface PackRule {
	readonly id: string;
	readonly family: string;
	readonly tier: string;
	readonly statement: string;
	readonly reason: string;
	readonly remediation: string;
	readonly enforcer: string;
	readonly triggers: ReadonlyArray<string>;
	readonly scope: ReadonlyArray<string>;
	readonly params: Readonly<Record<string, PackRuleParam>>;
	readonly ratchet?: unknown;
	readonly measureVersion: number;
	readonly fixtures: {
		readonly violating: ReadonlyArray<string>;
		readonly passing: ReadonlyArray<string>;
	};
}

export interface PackManifest {
	readonly id: string;
	readonly version: string;
	readonly description: string;
	readonly rules: ReadonlyArray<PackRule>;
	readonly enforcers: ReadonlyArray<unknown>;
	readonly drivers: ReadonlyArray<unknown>;
	readonly extractors: ReadonlyArray<unknown>;
	readonly measures: ReadonlyArray<unknown>;
	readonly capabilities: ReadonlyArray<unknown>;
	readonly assets: ReadonlyArray<unknown>;
	readonly maxWaiverDays: number;
}

// SPEC §3.4: rule data binding enforcers.
export interface Pack {
	readonly manifest: PackManifest;
	readonly enforcers: ReadonlyArray<Enforcer>;
	readonly drivers: ReadonlyArray<unknown>;
	readonly assets: ReadonlyArray<unknown>;
}
