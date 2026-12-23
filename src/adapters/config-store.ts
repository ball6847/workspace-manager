import { parse, stringify } from "@std/yaml";
import { Result } from "typescript-result";
import { AppError, AppErrorCode } from "../libs/app-error.ts";
import { wrapErrorResult } from "../libs/errors.ts";
import { parseWorkspaceConfig } from "../domain/config-schema.ts";
import type { ConfigStore } from "../ports/config-store.ts";
import type { WorkspaceConfig, WorkspaceConfigItem } from "../types/config.ts";

export class ConfigManager implements ConfigStore {
	private _cachedConfig: WorkspaceConfig | null = null;
	private _configFileMtime: number | null = null;

	constructor(private readonly configFile: string) {}

	get configPath(): string {
		return this.configFile;
	}

	async getConfig(): Promise<Result<WorkspaceConfig, AppError>> {
		const statResult = await Result.fromAsyncCatching(() => Deno.stat(this.configFile));
		if (!statResult.ok) {
			const code = statResult.error instanceof Deno.errors.NotFound ? AppErrorCode.CONFIG_NOT_FOUND : AppErrorCode.INTERNAL;
			return wrapErrorResult<WorkspaceConfig>(`Unable to stat config file`, statResult.error, code);
		}

		const currentMtime = statResult.value.mtime?.getTime() ?? null;

		if (this._cachedConfig !== null && this._configFileMtime !== null && currentMtime === this._configFileMtime) {
			return Result.ok(this._cachedConfig);
		}

		const parseResult = await this._parseConfig();
		if (!parseResult.ok) {
			return Result.error(parseResult.error);
		}

		this._cachedConfig = parseResult.value;
		this._configFileMtime = currentMtime;

		return Result.ok(this._cachedConfig);
	}

	private async _parseConfig(): Promise<Result<WorkspaceConfig, AppError>> {
		const readResult = await Result.fromAsyncCatching(async () => {
			const contents = await Deno.readTextFile(this.configFile);
			return parse(contents);
		});

		if (!readResult.ok) {
			return wrapErrorResult<WorkspaceConfig>(`Unable to read or parse config file`, readResult.error as Error, AppErrorCode.CONFIG_INVALID);
		}

		return parseWorkspaceConfig(readResult.value);
	}

	async writeConfig(config: WorkspaceConfig): Promise<Result<void, AppError>> {
		const result = await Result.fromAsyncCatching(async () => {
			const yamlContent = stringify(config);
			await Deno.writeTextFile(this.configFile, yamlContent);
		});

		if (!result.ok) {
			return wrapErrorResult(`Unable to write config file`, result.error as Error, AppErrorCode.CONFIG_WRITE_FAILED);
		}

		this._cachedConfig = null;
		const statResult = await Result.fromAsyncCatching(() => Deno.stat(this.configFile));
		if (statResult.ok) {
			this._configFileMtime = statResult.value.mtime?.getTime() ?? null;
		}

		return Result.ok();
	}

	async validateWorkspaceDir(workspaceRoot: string): Promise<Result<void, AppError>> {
		const stat = await Result.fromAsyncCatching(() => Deno.stat(workspaceRoot));
		if (!stat.ok) {
			return wrapErrorResult(`Workspace directory is not a directory`, stat.error);
		}
		if (!stat.value.isDirectory) {
			return Result.error(new AppError(AppErrorCode.PATH_INVALID, `Workspace directory is not a directory`));
		}
		return Result.ok();
	}

	getActiveWorkspaces(config: WorkspaceConfig): WorkspaceConfigItem[] {
		return config.workspaces.filter((item) => item.active);
	}

	getInactiveWorkspaces(config: WorkspaceConfig): WorkspaceConfigItem[] {
		return config.workspaces.filter((item) => !item.active);
	}

	async getWorkspaceConfig(workspaceRoot: string): Promise<Result<WorkspaceConfig, AppError>> {
		const validated = await this.validateWorkspaceDir(workspaceRoot);
		if (!validated.ok) {
			return Result.error(validated.error);
		}

		const parseResult = await this.getConfig();
		if (!parseResult.ok) {
			return Result.error(parseResult.error);
		}

		return parseResult;
	}

	enableWorkspace(workspacePath: string, config: WorkspaceConfig): Result<void, AppError> {
		const workspace = config.workspaces.find((item) => item.path === workspacePath);

		if (!workspace) {
			return Result.error(new AppError(AppErrorCode.CONFIG_INVALID, `Workspace not found at path: ${workspacePath}`));
		}

		if (workspace.active) {
			return Result.ok();
		}

		workspace.active = true;

		return Result.ok();
	}
}
