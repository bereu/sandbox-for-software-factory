/**
 * Claude Code PreToolUse guard (Edit|Write|MultiEdit): an agent may not weaken a test
 * on its own. Removing an `expect(` call, or adding `.skip`/`.only`/`.todo`/`.fails`,
 * in a `*.test.ts` or `*.oracle.ts` file is blocked with exit 2, and the reason is
 * fed back to the agent. A human makes such a change by hand.
 * (docs/exec-plans/active/dev-workflow-and-quality.md W4, ADR GEN-004)
 */
import { z } from "zod";
import { cli, Repo, type Run, type RunResult } from "./repo";

const TEST_FILE = /\.(?:test|oracle)\.ts$/;
const EXPECT = /\bexpect\(/g;
const DISABLED = /\b(?:test|it|describe)\.(?:skip|only|todo|fails)\b/g;

const editSchema = z.object({ old_string: z.string(), new_string: z.string() });
const inputSchema = z.object({
  tool_name: z.string(),
  tool_input: z.object({
    file_path: z.string().optional(),
    old_string: z.string().optional(),
    new_string: z.string().optional(),
    content: z.string().optional(),
    edits: z.array(editSchema).optional(),
  }),
});
export type HookInput = z.infer<typeof inputSchema>;

const count = (text: string, pattern: RegExp): number => text.match(pattern)?.length ?? 0;

/** The text a tool call removes and adds; undefined when it is not a test-file edit. */
function change(input: HookInput, current: string): { before: string; after: string } | undefined {
  const { file_path: path, old_string, new_string, content, edits } = input.tool_input;
  if (path === undefined || !TEST_FILE.test(path)) return undefined;
  if (content !== undefined) return { before: current, after: content };
  const pairs = edits ?? [{ old_string: old_string ?? "", new_string: new_string ?? "" }];
  return {
    before: pairs.map((e) => e.old_string).join("\n"),
    after: pairs.map((e) => e.new_string).join("\n"),
  };
}

/** Why the edit weakens a test, or undefined when it does not. */
export function weakening(input: HookInput, current: string): string | undefined {
  const diff = change(input, current);
  if (diff === undefined) return undefined;
  const lost = count(diff.before, EXPECT) - count(diff.after, EXPECT);
  if (lost > 0) return `removes ${lost} expect( call(s)`;
  if (count(diff.after, DISABLED) > count(diff.before, DISABLED))
    return "adds .skip/.only/.todo/.fails";
  return undefined;
}

/** The hook's verdict for one raw PreToolUse payload: exit 2 with a reason blocks the edit. */
export async function decide(payload: string): Promise<RunResult> {
  const input = inputSchema.parse(JSON.parse(payload));
  const path = input.tool_input.file_path ?? "";
  const reason = weakening(input, await new Repo(process.cwd()).read(path));
  if (reason === undefined) return { code: 0, output: "" };
  return {
    code: 2,
    output: `Blocked: this edit ${reason} in ${path}. Agents must not weaken tests to get green (ADR GEN-004). Fix the code, or add a stronger assertion; if the behavior really changed, stop and ask the human to change the test.\n`,
  };
}

/** The PreToolUse hook entry: the payload arrives on stdin. */
export const run: Run = async (_argv, _cwd, stdin) => decide(await stdin());

if (import.meta.main) await cli(run);
