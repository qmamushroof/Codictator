import type { Scope } from "../kernel/index.ts";

// SPEC §4.7.1 + §4.10.4: the optional gate inputs a scope threads to the
// engine: the proposed content when non-empty and the L4 range base.
export function optionalScope(scope: {
	readonly proposedContent?: string;
	readonly base?: string;
	readonly head?: string;
	readonly approvedAssertionRanges?: NonNullable<
		Scope["approvedAssertionRanges"]
	>;
	readonly wholeTree?: boolean;
}): {
	readonly proposedContent?: string;
	readonly base?: string;
	readonly head?: string;
	readonly approvedAssertionRanges?: NonNullable<
		Scope["approvedAssertionRanges"]
	>;
	readonly wholeTree?: boolean;
} {
	return {
		...(scope.wholeTree === true ? { wholeTree: true } : {}),
		...(scope.proposedContent === undefined || scope.proposedContent === ""
			? {}
			: { proposedContent: scope.proposedContent }),
		...(scope.base === undefined ? {} : { base: scope.base }),
		...(scope.head === undefined ? {} : { head: scope.head }),
		...(scope.approvedAssertionRanges === undefined
			? {}
			: {
					approvedAssertionRanges: scope.approvedAssertionRanges,
				}),
	};
}
