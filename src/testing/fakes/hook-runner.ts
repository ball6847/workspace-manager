import { Result } from "typescript-result";
import { AppError } from "../../libs/app-error.ts";
import type { HookContext, HookExecutionResult, HookRunner } from "../../ports/hook-runner.ts";
import type { PostSyncHook } from "../../types/config.ts";

export class FakeHookRunner implements HookRunner {
	hooks: Array<{ hook: PostSyncHook; context: HookContext }> = [];

	executeHook(hook: PostSyncHook, context: HookContext): Promise<Result<HookExecutionResult, AppError>> {
		this.hooks.push({ hook, context });
		return Promise.resolve(
			Result.ok({
				success: true,
				exitCode: 0,
				durationMs: 0,
			}),
		);
	}

	executeHooks(hooks: PostSyncHook[], context: HookContext): Promise<Result<HookExecutionResult[], AppError>> {
		const results: HookExecutionResult[] = [];
		for (const hook of hooks) {
			this.hooks.push({ hook, context });
			results.push({
				success: true,
				exitCode: 0,
				durationMs: 0,
			});
		}
		return Promise.resolve(Result.ok(results));
	}
}
