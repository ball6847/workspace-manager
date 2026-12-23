import type { Result } from "typescript-result";
import type { AppError } from "../libs/app-error.ts";

export type WorkspaceDiscoveryOptions = {
	/** When set, no directory search happens */
	config?: string;
	/** When set, the config file is looked up directly in this directory */
	workspaceRoot?: string;
	/** Config file name, defaults to "workspace.yml" */
	configFile?: string;
	/** Starting directory for the search, defaults to the current working directory */
	startDir?: string;
};

export type DiscoveryResult = {
	workspaceRoot: string;
	configPath: string;
};

export type WorkspaceDiscoveryPort = {
	discover(): Promise<Result<DiscoveryResult, AppError>>;
	configExistsAt(path: string): Promise<Result<boolean, AppError>>;
	getConfigFileName(): string;
};
