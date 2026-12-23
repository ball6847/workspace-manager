import { Result } from "typescript-result";
import { AppError, AppErrorCode } from "../../libs/app-error.ts";
import type { ConfigStore } from "../../ports/config-store.ts";
import type { WorkspaceConfig, WorkspaceConfigItem } from "../../types/config.ts";

export class FakeConfigStore implements ConfigStore {
	configPath: string;
	config: WorkspaceConfig;
	writes: WorkspaceConfig[] = [];
	validated: string[] = [];

	constructor(configPath: string, config: WorkspaceConfig) {
		this.configPath = configPath;
		this.config = config;
	}

	getConfig(): Promise<Result<WorkspaceConfig, AppError>> {
		return Promise.resolve(Result.ok(this.config));
	}

	writeConfig(config: WorkspaceConfig): Promise<Result<void, AppError>> {
		this.writes.push(config);
		this.config = config;
		return Promise.resolve(Result.ok());
	}

	async getWorkspaceConfig(workspaceRoot: string): Promise<Result<WorkspaceConfig, AppError>> {
		const validated = await this.validateWorkspaceDir(workspaceRoot);
		if (!validated.ok) {
			return Result.error(validated.error);
		}
		return this.getConfig();
	}

	validateWorkspaceDir(workspaceRoot: string): Promise<Result<void, AppError>> {
		this.validated.push(workspaceRoot);
		return Promise.resolve(Result.ok());
	}

	getActiveWorkspaces(config: WorkspaceConfig): WorkspaceConfigItem[] {
		return config.workspaces.filter((item) => item.active);
	}

	getInactiveWorkspaces(config: WorkspaceConfig): WorkspaceConfigItem[] {
		return config.workspaces.filter((item) => !item.active);
	}

	enableWorkspace(workspacePath: string, config: WorkspaceConfig): Result<void, AppError> {
		const workspace = config.workspaces.find((item) => item.path === workspacePath);
		if (!workspace) {
			return Result.error(new AppError(AppErrorCode.CONFIG_INVALID, `Workspace not found at path: ${workspacePath}`));
		}
		workspace.active = true;
		return Result.ok();
	}
}
