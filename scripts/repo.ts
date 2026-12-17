import { resolve } from "node:path";

/** A git working tree the quality scripts read; `cwd` lets tests point them at a fixture repo. */
export class Repo {
  constructor(private readonly cwd: string) {}

  /** git stdout, or "" when git fails (a path missing at the base, for example). */
  git(args: string[]): string {
    const result = Bun.spawnSync(["git", ...args], { cwd: this.cwd });
    return result.exitCode === 0 ? result.stdout.toString() : "";
  }

  /** The merge base of `base` and HEAD; throws when `base` is unknown. */
  mergeBase(base: string): string {
    const sha = this.git(["merge-base", base, "HEAD"]).trim();
    if (sha === "") throw new Error(`git merge-base ${base} HEAD failed; fetch ${base} first`);
    return sha;
  }

  /** Runs a command here with inherited output; returns its exit code. */
  exec(command: string[]): number {
    return Bun.spawnSync(command, { cwd: this.cwd, stdio: ["inherit", "inherit", "inherit"] })
      .exitCode;
  }

  /** A working-tree file's text, or "" when it does not exist. */
  async read(path: string): Promise<string> {
    const file = Bun.file(resolve(this.cwd, path));
    return (await file.exists()) ? file.text() : "";
  }
}

/** One CLI result, so tests can run a script in-process. */
export interface RunResult {
  code: number;
  output: string;
}

export type Run = (argv: string[], cwd: string, stdin: () => Promise<string>) => Promise<RunResult>;

/** Runs a script's `run` as a CLI: output to stdout on success, stderr on failure. */
export async function cli(run: Run): Promise<void> {
  const stdin = Bun.stdin.text.bind(Bun.stdin);
  const { code, output } = await run(Bun.argv.slice(2), process.cwd(), stdin);
  (code === 0 ? process.stdout : process.stderr).write(output);
  process.exitCode = code;
}
