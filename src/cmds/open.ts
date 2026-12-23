import { blue, green, yellow } from "@std/fmt/colors";
import { Result } from "typescript-result";
import type { AppContext } from "../composition.ts";
import { AppError, AppErrorCode } from "../libs/app-error.ts";
import type { HookExecutionResult } from "../ports/hook-runner.ts";
import type { OpenWorkspaceInfo } from "../services/open.ts";
import { InteractivePrompt } from "../libs/prompts.ts";

export type OpenCommandOption = {
	config?: string;
	workspaceRoot?: string;
	debug?: boolean;
	editor?: string;
	workspace?: string;
};

export async function openCommand(ctx: AppContext, option: OpenCommandOption): Promise<Result<void, AppError>> {
	const listResult = await ctx.openService.listWorkspaces({
		config: option.config,
		workspaceRoot: option.workspaceRoot,
		debug: option.debug,
		editor: option.editor,
	});

	if (!listResult.ok) {
		return Result.error(listResult.error);
	}

	const { workspaces, editor } = listResult.value;

	if (workspaces.length === 0) {
		return Result.error(new AppError(AppErrorCode.CONFIG_INVALID, "No workspaces found in configuration"));
	}

	if (!editor) {
		return Result.error(
			new AppError(
				AppErrorCode.CONFIG_INVALID,
				"No editor configured. Set 'editor' in workspace.yml or $EDITOR environment variable",
			),
		);
	}

	if (option.debug) {
		console.log(blue(`Using editor: ${editor}`));
	}

	let selected: OpenWorkspaceInfo;
	if (option.workspace) {
		const found = workspaces.find((w) => w.path === option.workspace);
		if (!found) {
			return Result.error(new AppError(AppErrorCode.CONFIG_INVALID, `Workspace not found: ${option.workspace}`, { context: { path: option.workspace } }));
		}
		selected = found;
	} else {
		const pickedResult = await presentWorkspaceSelector(workspaces);
		if (!pickedResult.ok) {
			if (pickedResult.error.code === AppErrorCode.CANCELLED) {
				return Result.ok();
			}
			return Result.error(pickedResult.error);
		}
		if (pickedResult.value === null) {
			return Result.ok();
		}
		selected = pickedResult.value;
	}

	if (option.debug) {
		console.log(blue(`Selected workspace: ${selected.path}`));
	}

	let enableIfDisabled = selected.isActive;

	if (!selected.isActive) {
		const interactivePrompt = new InteractivePrompt();
		const confirmResult = await interactivePrompt.promptForEnableAndSync(selected.path);
		if (!confirmResult.ok) {
			return Result.error(confirmResult.error);
		}
		if (!confirmResult.value) {
			console.log(blue("💡 Run 'workspace-manager enable' to enable workspaces manually"));
			return Result.ok();
		}
		enableIfDisabled = true;
	}

	const prepareResult = await ctx.openService.prepareWorkspace({
		config: option.config,
		workspaceRoot: option.workspaceRoot,
		debug: option.debug,
		path: selected.path,
		enableIfDisabled,
		editor,
	});

	if (!prepareResult.ok) {
		return Result.error(prepareResult.error);
	}

	const prepareReport = prepareResult.value;

	for (const hookResult of prepareReport.globalHookResults) {
		processGlobalHookResult(hookResult);
	}
	for (const hookResult of prepareReport.workspaceHookResults) {
		processHookResult(hookResult, selected.path);
	}

	return ctx.openService.openInEditor(prepareReport.directory, editor);
}

async function presentWorkspaceSelector(
	workspaces: OpenWorkspaceInfo[],
): Promise<Result<OpenWorkspaceInfo | null, AppError>> {
	const interactivePrompt = new InteractivePrompt();

	const workspacesForPrompt = workspaces.map((w) => ({
		path: w.path,
		url: w.url,
		branch: w.branch,
		active: w.isActive,
	}));

	const result = await interactivePrompt.promptForWorkspaceSelectionSingle(workspacesForPrompt);

	if (!result.ok) {
		return Result.error(result.error);
	}

	if (result.value === null) {
		return Result.ok(null);
	}

	const found = workspaces.find((w) => w.path === result.value);
	if (!found) {
		return Result.error(new AppError(AppErrorCode.CONFIG_INVALID, `Workspace not found: ${result.value}`));
	}

	return Result.ok(found);
}

function processHookResult(hookResult: HookExecutionResult, workspacePath: string): void {
	if (hookResult.success) {
		console.log(green(`✅ Hook completed for ${workspacePath} in ${hookResult.durationMs}ms`));
		return;
	}

	console.log(yellow(`⚠️  Hook failed for ${workspacePath} with exit code ${hookResult.exitCode}`));
}

function processGlobalHookResult(hookResult: HookExecutionResult): void {
	if (hookResult.success) {
		console.log(green(`✅ Global hook completed in ${hookResult.durationMs}ms`));
		return;
	}

	console.log(yellow(`⚠️  Global hook failed with exit code ${hookResult.exitCode}`));
}
