import { Result } from "typescript-result";
import { AppError, AppErrorCode } from "../libs/app-error.ts";
import type { GoAvailabilityPort, GoWorkPort } from "../ports/go-work.ts";

const decoder = new TextDecoder();

export class GoWork implements GoWorkPort, GoAvailabilityPort {
	constructor(private cwd?: string) {}

	static async isAvailable(): Promise<Result<boolean, AppError>> {
		const result = await Result.fromAsyncCatching(async () => {
			const command = new Deno.Command("go", {
				args: ["version"],
				stdout: "piped",
				stderr: "piped",
			});
			return await command.output();
		});

		if (!result.ok) {
			return Result.ok(false);
		}

		return Result.ok(true);
	}

	isAvailable(): Promise<Result<boolean, AppError>> {
		return GoWork.isAvailable();
	}

	/** Runs `go work init`. Go detects go.work in parent directories. */
	async init(): Promise<Result<void, AppError>> {
		const result = await Result.fromAsyncCatching(async () => {
			const command = new Deno.Command("go", {
				args: ["work", "init"],
				stdout: "piped",
				stderr: "piped",
				cwd: this.cwd,
			});
			return await command.output();
		});
		if (!result.ok) {
			return Result.error(
				new AppError(AppErrorCode.GO_WORK_FAILED, `failed to run "go work init"`, { cause: result.error }),
			);
		}

		const stderr = decoder.decode(result.value.stderr).trim();
		if (stderr !== "" && !stderr.endsWith("go.work already exists")) {
			return Result.error(
				new AppError(AppErrorCode.GO_WORK_FAILED, `expected stderr to end with "go.work already exists", got "${stderr}"`),
			);
		}
		return Result.ok();
	}

	async use(paths: string[]): Promise<Result<void, AppError>> {
		const result = await Result.fromAsyncCatching(async () => {
			const command = new Deno.Command("go", {
				args: ["work", "use", ...paths],
				stdout: "piped",
				stderr: "piped",
				cwd: this.cwd,
			});
			return await command.output();
		});

		if (!result.ok) {
			return Result.error(
				new AppError(AppErrorCode.GO_WORK_FAILED, `failed to run "go work use"`, { cause: result.error }),
			);
		}

		if (result.value.code !== 0) {
			const stderr = decoder.decode(result.value.stderr);
			return Result.error(new AppError(AppErrorCode.GO_WORK_FAILED, stderr.trim()));
		}

		return Result.ok();
	}

	/**
	 * Runs `go work edit -dropuse` once per path; the flag takes a single argument.
	 * Paths must match go.work entries, or go silently ignores them.
	 */
	async remove(paths: string[]): Promise<Result<void, AppError>> {
		for (const path of paths) {
			const result = await Result.fromAsyncCatching(async () => {
				const command = new Deno.Command("go", {
					args: ["work", "edit", "-dropuse", path],
					stdout: "piped",
					stderr: "piped",
					cwd: this.cwd,
				});
				return await command.output();
			});

			if (!result.ok) {
				return Result.error(
					new AppError(AppErrorCode.GO_WORK_FAILED, `failed to run "go work edit -dropuse" for path: ${path}`, { cause: result.error }),
				);
			}

			if (result.value.code !== 0) {
				const stderr = decoder.decode(result.value.stderr);
				return Result.error(new AppError(AppErrorCode.GO_WORK_FAILED, `Failed to remove path "${path}": ${stderr.trim()}`));
			}
		}

		return Result.ok();
	}
}
