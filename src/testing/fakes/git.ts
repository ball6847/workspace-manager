import { Result } from "typescript-result";
import { AppError, AppErrorCode } from "../../libs/app-error.ts";
import type { BranchState, GitPort, SyncBranchResult } from "../../ports/git.ts";

export type FakeGitState = {
	currentBranch?: string;
	isRepo?: boolean;
	isClean?: boolean;
	modifiedFiles?: number;
	untrackedFiles?: number;
	isDetached?: boolean;
	isHeadBehindBranch?: boolean;
	headSha?: string;
	syncBranchUpdated?: boolean;
	failNextMethods?: string[];
	batchInitInitializes?: string[];
};

export type FakeGitOptions = {
	cwd?: string;
	sharedStates?: Map<string, FakeGitState>;
	dirs?: Set<string>;
};

export class FakeGit implements GitPort {
	calls: { method: string; args: unknown[] }[] = [];
	private readonly failures = new Map<string, AppError>();

	constructor(
		private readonly state: FakeGitState = {},
		private readonly options: FakeGitOptions = {},
	) {
		for (const method of state.failNextMethods ?? []) {
			this.failNextFor(method);
		}
	}

	failNextFor(method: string, error?: AppError): void {
		this.failures.set(method, error ?? new AppError(AppErrorCode.GIT_FAILED, `fake ${method} failure`));
	}

	private record(method: string, args: unknown[]): void {
		this.calls.push({ method, args });
	}

	private takeFailure(method: string): AppError | undefined {
		const error = this.failures.get(method);
		if (error) {
			this.failures.delete(method);
		}
		return error;
	}

	private nextResult(method: string): Result<void, AppError> {
		const failure = this.takeFailure(method);
		if (failure) {
			return Result.error(failure);
		}
		return Result.ok();
	}

	submoduleAdd(url: string, path: string, branch?: string): Promise<Result<void, AppError>> {
		this.record("submoduleAdd", [url, path, branch]);
		const result = this.nextResult("submoduleAdd");
		if (result.ok) {
			this.markChildInitialized(path);
		}
		return Promise.resolve(result);
	}

	submoduleRemove(path: string): Promise<Result<void, AppError>> {
		this.record("submoduleRemove", [path]);
		return Promise.resolve(this.nextResult("submoduleRemove"));
	}

	submoduleInit(path: string): Promise<Result<void, AppError>> {
		this.record("submoduleInit", [path]);
		const result = this.nextResult("submoduleInit");
		if (result.ok) {
			this.markChildInitialized(path);
		}
		return Promise.resolve(result);
	}

	submoduleInitMany(paths: string[], jobs: number): Promise<Result<void, AppError>> {
		this.record("submoduleInitMany", [...paths, String(jobs)]);
		const result = this.nextResult("submoduleInitMany");
		if (result.ok) {
			const toInitialize = this.state.batchInitInitializes ?? paths;
			for (const path of toInitialize) {
				this.markChildInitialized(path);
			}
		}
		return Promise.resolve(result);
	}

	private markChildInitialized(path: string): void {
		if (!this.options.cwd) {
			return;
		}
		const childCwd = `${this.options.cwd}/${path}`;
		if (this.options.dirs) {
			this.options.dirs.add(childCwd);
		}
		if (this.options.sharedStates) {
			const childState = this.options.sharedStates.get(childCwd) ?? {};
			childState.isRepo = true;
			this.options.sharedStates.set(childCwd, childState);
		}
	}

	checkoutBranch(branch: string): Promise<Result<void, AppError>> {
		this.record("checkoutBranch", [branch]);
		const result = this.nextResult("checkoutBranch");
		if (result.ok) {
			this.state.currentBranch = branch;
			this.state.isDetached = false;
		}
		return Promise.resolve(result);
	}

	getCurrentBranch(): Promise<Result<string, AppError>> {
		this.record("getCurrentBranch", []);
		const failure = this.takeFailure("getCurrentBranch");
		if (failure) {
			return Promise.resolve(Result.error(failure));
		}
		return Promise.resolve(Result.ok(this.state.currentBranch ?? "main"));
	}

	isDetachedHead(): Promise<Result<boolean, AppError>> {
		this.record("isDetachedHead", []);
		const failure = this.takeFailure("isDetachedHead");
		if (failure) {
			return Promise.resolve(Result.error(failure));
		}
		return Promise.resolve(Result.ok(this.state.isDetached ?? false));
	}

	getBranchState(): Promise<Result<BranchState, AppError>> {
		this.record("getBranchState", []);
		const failure = this.takeFailure("getBranchState");
		if (failure) {
			return Promise.resolve(Result.error(failure));
		}
		if (this.state.isDetached) {
			return Promise.resolve(Result.ok({ detached: true, branch: null }));
		}
		return Promise.resolve(Result.ok({ detached: false, branch: this.state.currentBranch ?? "main" }));
	}

	isHeadBehindBranch(branch: string): Promise<Result<boolean, AppError>> {
		this.record("isHeadBehindBranch", [branch]);
		const failure = this.takeFailure("isHeadBehindBranch");
		if (failure) {
			return Promise.resolve(Result.error(failure));
		}
		return Promise.resolve(Result.ok(this.state.isHeadBehindBranch ?? false));
	}

	getHeadSha(): Promise<Result<string, AppError>> {
		this.record("getHeadSha", []);
		const failure = this.takeFailure("getHeadSha");
		if (failure) {
			return Promise.resolve(Result.error(failure));
		}
		return Promise.resolve(Result.ok(this.state.headSha ?? "a1b2c3d"));
	}

	pullOriginBranch(branch: string): Promise<Result<void, AppError>> {
		this.record("pullOriginBranch", [branch]);
		return Promise.resolve(this.nextResult("pullOriginBranch"));
	}

	syncBranch(branch: string): Promise<Result<SyncBranchResult, AppError>> {
		this.record("syncBranch", [branch]);
		const failure = this.takeFailure("syncBranch");
		if (failure) {
			return Promise.resolve(Result.error(failure));
		}
		return Promise.resolve(Result.ok({ updated: this.state.syncBranchUpdated ?? true }));
	}

	isRepository(): Promise<Result<boolean, AppError>> {
		this.record("isRepository", []);
		const failure = this.takeFailure("isRepository");
		if (failure) {
			return Promise.resolve(Result.error(failure));
		}
		if (this.state.isRepo !== undefined) {
			return Promise.resolve(Result.ok(this.state.isRepo));
		}
		if (this.options.cwd && this.options.dirs) {
			return Promise.resolve(Result.ok(this.options.dirs.has(this.options.cwd)));
		}
		return Promise.resolve(Result.ok(true));
	}

	isWorkingDirectoryClean(): Promise<Result<boolean, AppError>> {
		this.record("isWorkingDirectoryClean", []);
		const failure = this.takeFailure("isWorkingDirectoryClean");
		if (failure) {
			return Promise.resolve(Result.error(failure));
		}
		return Promise.resolve(Result.ok(this.state.isClean ?? true));
	}

	getPorcelainStatus(): Promise<Result<{ modified: number; untracked: number }, AppError>> {
		this.record("getPorcelainStatus", []);
		const failure = this.takeFailure("getPorcelainStatus");
		if (failure) {
			return Promise.resolve(Result.error(failure));
		}
		return Promise.resolve(Result.ok({ modified: this.state.modifiedFiles ?? 0, untracked: this.state.untrackedFiles ?? 0 }));
	}

	stash(message?: string): Promise<Result<void, AppError>> {
		this.record("stash", [message]);
		return Promise.resolve(this.nextResult("stash"));
	}

	stashPop(): Promise<Result<void, AppError>> {
		this.record("stashPop", []);
		return Promise.resolve(this.nextResult("stashPop"));
	}

	fetch(): Promise<Result<void, AppError>> {
		this.record("fetch", []);
		return Promise.resolve(this.nextResult("fetch"));
	}
}
