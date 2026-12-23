import { blue, green, yellow } from "@std/fmt/colors";
import { Result } from "typescript-result";
import type { AppContext } from "../composition.ts";
import { AppError, AppErrorCode } from "../libs/app-error.ts";
import { InteractivePrompt } from "../libs/prompts.ts";

export type EnableCommandOption = {
	config?: string;
	workspaceRoot?: string;
	debug?: boolean;
	concurrency?: number;
	yes?: boolean;
};

export async function enableCommand(ctx: AppContext, option: EnableCommandOption): Promise<Result<void, AppError>> {
	const discovery = ctx.createDiscovery({
		config: option.config,
		workspaceRoot: option.workspaceRoot,
	});

	const discoverResult = await discovery.discover();
	if (!discoverResult.ok) {
		return Result.error(discoverResult.error);
	}

	const { workspaceRoot, configPath } = discoverResult.value;
	const validated = await ctx.fileSystem.isDir(workspaceRoot);
	if (!validated.ok) {
		return Result.error(validated.error);
	}

	const configStore = ctx.createConfigStore(configPath);
	const parseResult = await configStore.getConfig();
	if (!parseResult.ok) {
		return Result.error(parseResult.error);
	}
	const config = parseResult.value;

	if (config.workspaces.length === 0) {
		console.log(yellow("⚠️  No workspaces found"));
		return Result.ok();
	}

	if (option.debug) {
		console.log(blue(`📊 Found ${config.workspaces.length} workspaces`));
	}

	const interactivePrompt = new InteractivePrompt();
	const selectedPathsResult = await interactivePrompt.promptForWorkspaceSelection(config.workspaces);

	if (!selectedPathsResult.ok) {
		if (selectedPathsResult.error.code === AppErrorCode.CANCELLED) {
			console.log(yellow("⚠️  Operation cancelled"));
			return Result.ok();
		}
		return Result.error(selectedPathsResult.error);
	}

	const enableResult = await ctx.enableService.enablePaths({
		config: option.config,
		workspaceRoot: option.workspaceRoot,
		debug: option.debug,
		paths: selectedPathsResult.value,
	});

	if (!enableResult.ok) {
		return Result.error(enableResult.error);
	}

	const report = enableResult.value;
	for (const path of report.enabledPaths) {
		console.log(green(`✅ Enabled: ${path}`));
	}
	for (const path of report.disabledPaths) {
		console.log(yellow(`⏸️  Disabled: ${path}`));
	}
	if (!report.changed) {
		console.log(blue("ℹ️  No changes made"));
	}

	if (!option.yes && !(await confirmSync())) {
		console.log(blue("💡 Run 'workspace-manager sync' to apply changes"));
		return Result.ok();
	}

	const syncResult = await ctx.syncService.run({
		config: option.config,
		workspaceRoot: option.workspaceRoot,
		debug: option.debug,
		concurrency: option.concurrency,
	});

	if (!syncResult.ok) {
		return Result.error(syncResult.error);
	}

	return Result.ok();
}

async function confirmSync(): Promise<boolean> {
	const interactivePrompt = new InteractivePrompt();
	const result = await interactivePrompt.promptForSyncWithInput();
	if (!result.ok) {
		return false;
	}
	const answer = result.value.toLowerCase();
	return answer !== "n" && answer !== "no";
}
