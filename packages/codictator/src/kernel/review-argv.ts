// SPEC §4.12.4: compare the observed native shell argv with CLI argv,
// recording only its digest. Compound and substituted commands cannot attest.
import { sha256Text } from "./hash.ts";
import { stableStringify } from "./json.ts";
import { analyseShell } from "./shell-scan.ts";

// A valid Git path cannot contain NUL. Use its digest to conservatively
// attribute a write if the hook cannot fit its whole path list in the log.
export const UNKNOWN_WRITE_PATH_HASH = sha256Text("\0");

export function reviewArgvHash(
	argv: ReadonlyArray<string>,
): string | undefined {
	return argv[0] === "review" && argv[1] === "submit"
		? sha256Text(stableStringify(argv))
		: undefined;
}

function singleReviewCommand(source: string) {
	const analysis = analyseShell(source);
	if (!analysis.ok || analysis.value.pipelines.length !== 1) {
		return undefined;
	}
	const [pipeline] = analysis.value.pipelines;
	const [command] = pipeline?.commands ?? [];
	return pipeline?.commands.length === 1 &&
		command &&
		!command.elevated &&
		command.embedded.length === 0
		? command
		: undefined;
}

export function observedReviewArgvHash(source: string): string | undefined {
	if (
		!/^\s*(?:codictator(?:\.exe)?|node(?:\.exe)?)\s/u.test(source) ||
		/[$`\n\r;&|<>]/u.test(source)
	) {
		return undefined;
	}
	const command = singleReviewCommand(source);
	if (command === undefined) {
		return undefined;
	}
	if (command.name === "node" || command.name === "node.exe") {
		const [script, ...args] = command.argv;
		return script?.replace(/\\/g, "/").endsWith("/codictator/dist/cli/main.js")
			? reviewArgvHash(args)
			: undefined;
	}
	return reviewArgvHash(command.argv);
}
