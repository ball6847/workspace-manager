import { Result } from "typescript-result";
import { AppError, AppErrorCode } from "../libs/app-error.ts";
import { blue, gray, yellow } from "@std/fmt/colors";
import type { HookContext, HookExecutionResult, HookRunner } from "../ports/hook-runner.ts";
import type { PostSyncHook } from "../types/config.ts";

export class HookExecutor implements HookRunner {
	constructor(private readonly _debug: boolean = false) {}

	async executeHook(hook: PostSyncHook, context: HookContext): Promise<Result<HookExecutionResult, AppError>> {
		const startTime = Date.now();

		const substitutedCmd = this._substituteVariables(hook.cmd, context);
		const substitutedWorkDir = hook.workDir ? this._substituteVariable(hook.workDir, context) : context.root;

		console.log(blue(`Running hook: ${substitutedCmd.join(" ")}`));

		if (this._debug) {
			console.log(gray(`  workDir: ${substitutedWorkDir}`));
		}

		const env = { ...Deno.env.toObject(), ...hook.env };
		const command = new Deno.Command(substitutedCmd[0], {
			args: substitutedCmd.slice(1),
			cwd: substitutedWorkDir,
			env,
			// Inherit stdio so hooks can prompt interactively and stream output live.
			stdin: "inherit",
			stdout: "inherit",
			stderr: "inherit",
		});

		const timeout = hook.timeout || 60000;

		const child = command.spawn();

		// With inherited stdio there is no child.output() fallback, so race against child.status.
		let timer: ReturnType<typeof setTimeout> | undefined;
		const timeoutPromise = new Promise<never>((_, reject) => {
			timer = setTimeout(() => {
				child.kill();
				reject(new Error(`Hook execution timed out after ${timeout}ms`));
			}, timeout);
		});

		const raceResult = await Result.fromAsyncCatching(() => Promise.race([child.status, timeoutPromise]));

		if (timer !== undefined) {
			clearTimeout(timer);
		}

		if (!raceResult.ok) {
			if (raceResult.error.message.includes("timed out")) {
				return Result.error(new AppError(AppErrorCode.HOOK_FAILED, raceResult.error.message, { cause: raceResult.error }));
			}
			return Result.error(
				new AppError(AppErrorCode.HOOK_FAILED, `Hook execution failed: ${raceResult.error}`, { cause: raceResult.error }),
			);
		}

		const durationMs = Date.now() - startTime;
		const status = raceResult.value;

		if (this._debug) {
			console.log(gray(`Hook completed in ${durationMs}ms`));
		}

		const executionResult: HookExecutionResult = {
			success: status.success,
			exitCode: status.code,
			durationMs,
		};

		if (!status.success) {
			console.log(yellow(`Hook exited with non-zero status: ${status.code}`));
		}

		return Result.ok(executionResult);
	}

	async executeHooks(hooks: PostSyncHook[], context: HookContext): Promise<Result<HookExecutionResult[], AppError>> {
		const results: HookExecutionResult[] = [];

		for (const hook of hooks) {
			const result = await this.executeHook(hook, context);
			if (!result.ok) {
				return Result.error(result.error);
			}
			results.push(result.value);
		}

		return Result.ok(results);
	}

	private _substituteVariable(value: string, context: HookContext): string {
		const keys: (keyof typeof context)[] = ["root", "path"];
		let result = value;
		for (const key of keys) {
			result = result.replace(new RegExp(`\\{${key}\\}`, "g"), context[key]);
		}
		return result;
	}

	private _substituteVariables(values: string[], context: HookContext): string[] {
		return values.map((value) => this._substituteVariable(value, context));
	}
}
