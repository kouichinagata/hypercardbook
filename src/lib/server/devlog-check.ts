export type DevlogText = { feature: string; problem: string; cause: string; solution: string };

// The AI sometimes leaves pieces of its own tool-call format at the end of a value
const TOOL_MARKUP = /<\/?(?:antml:)?(?:invoke|parameter|function_calls|feature|problem|cause|solution)\b[^>]*>/g;
const clean = (value: unknown, max: number) =>
	String(value ?? '').replace(TOOL_MARKUP, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/** An empty solution = not solved yet. */
export function normalizeDevlog(args: any): DevlogText | null {
	const text = {
		feature: clean(args?.feature, 60),
		problem: clean(args?.problem, 300),
		cause: clean(args?.cause, 300),
		solution: clean(args?.solution, 500)
	};
	return text.feature && text.problem ? text : null;
}

// No "g" flag: these are used with test()
const PRIVATE = [
	/\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{16,}/,
	/\bAIza[\w-]{30,}/,
	/\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{20,}/,
	/\beyJ[\w-]+\.[\w-]+\.[\w-]+/,
	/(?:password|passwd|secret|token|api[_ -]?key|パスワード|暗証番号)\s*(?:[:=：]|は)\s*\S+/i,
	/[\w.+-]+@[\w-]+\.[\w.-]+/,
	/https?:\/\/\w|www\./i,
	/(?<!\d)(?:\+\d{1,3}[- ]?\d{1,4}|0\d{1,4})[- ]\d{1,4}[- ]\d{3,4}(?!\d)/,
	/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
];

/** Tells whether the text holds a secret, contact details, a URL or an ID. Names are not found. */
export const hasPrivateData = (text: DevlogText) =>
	Object.values(text).some((value) => PRIVATE.some((pattern) => pattern.test(value)));
