// SPEC §4.12.2: the seven mandatory phases in order.
export const MANDATORY_PHASES: ReadonlyArray<string> = [
	"discovery",
	"planning",
	"implementation",
	"validation",
	"review",
	"record",
	"integrate",
];

export function isMandatoryPhase(value: string): boolean {
	return MANDATORY_PHASES.includes(value);
}

// SPEC §4.12.2: the mandatory phases keep their relative order; removing
// or reordering one is CDX-E105, as is inserting a custom phase before
// discovery.
export function validatePhaseOrder(order: ReadonlyArray<string>): boolean {
	let cursor = -1;
	for (const mandatory of MANDATORY_PHASES) {
		const at = order.indexOf(mandatory);
		if (at < 0 || at <= cursor) {
			return false;
		}
		cursor = at;
	}
	return true;
}
