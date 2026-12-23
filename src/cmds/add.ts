import { blue, yellow } from "@std/fmt/colors";
import { Result } from "typescript-result";
import type { AppContext } from "../composition.ts";
import { AppError, AppErrorCode } from "../libs/app-error.ts";
import { extractRepoName } from "../domain/workspaces.ts";
import { InteractivePrompt } from "../libs/prompts.ts";

export type AddCommandOption = {
	repo?: string;
	path?: string;
	branch?: string;
	go?: boolean;
	sync?: boolean;
	yes?: boolean;
	config?: string;
	workspaceRoot?: string;
	debug?: boolean;
	concurrency?: number;
};

export async function addCommand(ctx: AppContext, option: AddCommandOption): Promise<Result<void, AppError>> {
	if (option.yes) {
		return await runNonInteractiveMode(ctx, option);
	}

	return await runInteractiveMode(ctx, option);
}

async function runNonInteractiveMode(ctx: AppContext, option: AddCommandOption): Promise<Result<void, AppError>> {
	if (!option.repo) {
		return Result.error(new AppError(AppErrorCode.INVALID_INPUT, "Repository URL is required in non-interactive mode"));
	}

	const addResult = await ctx.addService.add({
		config: option.config,
		workspaceRoot: option.workspaceRoot,
		debug: option.debug,
		repo: option.repo,
		path: option.path,
		branch: option.branch,
		isGolang: option.go,
	});

	if (!addResult.ok) {
		return Result.error(addResult.error);
	}

	if (option.sync && addResult.value.added) {
		const syncResult = await ctx.syncService.run({
			config: addResult.value.configPath,
			workspaceRoot: addResult.value.workspaceRoot,
			debug: option.debug,
			concurrency: option.concurrency,
		});
		if (!syncResult.ok) {
			return Result.error(syncResult.error);
		}
	}

	return Result.ok();
}

async function runInteractiveMode(ctx: AppContext, option: AddCommandOption): Promise<Result<void, AppError>> {
	const interactivePrompt = new InteractivePrompt();
	let hasAddedWorkspaces = false;

	while (true) {
		console.log(blue("\n📦 Adding a new workspace repository"));

		const repoResult = await promptOrCancel(interactivePrompt.promptForRepo(option.repo));
		if (!repoResult.ok) {
			return Result.error(repoResult.error);
		}
		const repo = repoResult.value;
		if (repo === null) {
			break;
		}

		if (repo.trim() === "") {
			console.log(yellow("⚠️  No repository URL provided"));
			continue;
		}

		const pathResult = await promptOrCancel(interactivePrompt.promptForPath(extractRepoName(repo)));
		if (!pathResult.ok) {
			return Result.error(pathResult.error);
		}
		const pathInput = pathResult.value;
		if (pathInput === null) {
			break;
		}
		const workspacePath = pathInput || extractRepoName(repo);

		const branchResult = await promptOrCancel(interactivePrompt.promptForBranch());
		if (!branchResult.ok) {
			return Result.error(branchResult.error);
		}
		const branchInput = branchResult.value;
		if (branchInput === null) {
			break;
		}
		const branch = branchInput || "main";

		const goResult = await promptOrCancel(interactivePrompt.promptForGo());
		if (!goResult.ok) {
			return Result.error(goResult.error);
		}
		const isGolang = goResult.value;
		if (isGolang === null) {
			break;
		}

		const addResult = await ctx.addService.add({
			config: option.config,
			workspaceRoot: option.workspaceRoot,
			debug: option.debug,
			repo,
			path: workspacePath,
			branch,
			isGolang,
		});

		if (!addResult.ok) {
			return Result.error(addResult.error);
		}

		if (addResult.value.alreadyExisted) {
			console.log(yellow(`⚠️  Workspace already exists: ${addResult.value.workspacePath}`));
			continue;
		}

		hasAddedWorkspaces = true;

		const continueResult = await promptOrCancel(interactivePrompt.promptForContinue());
		if (!continueResult.ok) {
			return Result.error(continueResult.error);
		}
		if (!continueResult.value) {
			break;
		}
	}

	if (hasAddedWorkspaces) {
		const syncResult = await interactivePrompt.promptForSync();
		if (!syncResult.ok || !syncResult.value) {
			console.log(blue("💡 Run 'workspace-manager sync' to apply changes"));
			return Result.ok();
		}

		const performSyncResult = await ctx.syncService.run({
			config: option.config,
			workspaceRoot: option.workspaceRoot,
			debug: option.debug,
			concurrency: option.concurrency,
		});
		if (!performSyncResult.ok) {
			return Result.error(performSyncResult.error);
		}
	}

	return Result.ok();
}

type PromptOutcome<T> =
	| { ok: true; value: T | null }
	| { ok: false; error: AppError };

async function promptOrCancel<T>(prompt: Promise<Result<T, AppError>>): Promise<PromptOutcome<T>> {
	const result = await prompt;
	if (result.ok) {
		return { ok: true, value: result.value ?? null };
	}
	if (result.error.code === AppErrorCode.CANCELLED) {
		console.log(yellow("⚠️  Operation cancelled"));
		return { ok: true, value: null };
	}
	return { ok: false, error: result.error };
}
