import { dirname, join, resolve } from "@std/path";
import { Result } from "typescript-result";
import { AppError, AppErrorCode } from "../libs/app-error.ts";
import type { FileSystemPort } from "../ports/file-system.ts";
import type { DiscoveryResult, WorkspaceDiscoveryOptions, WorkspaceDiscoveryPort } from "../ports/workspace-discovery.ts";

export class WorkspaceDiscovery implements WorkspaceDiscoveryPort {
	private readonly configFile: string;
	private readonly startDir: string;
	private readonly providedConfig: string | undefined;
	private readonly providedWorkspaceRoot: string | undefined;
	private readonly fileSystem: FileSystemPort;

	private static readonly DEFAULT_CONFIG_FILE = "workspace.yml";
	private static readonly MAX_DEPTH = 50;

	constructor(options: WorkspaceDiscoveryOptions = {}, fileSystem: FileSystemPort) {
		this.configFile = options.configFile ?? WorkspaceDiscovery.DEFAULT_CONFIG_FILE;
		this.startDir = options.startDir ?? Deno.cwd();
		this.providedConfig = options.config;
		this.providedWorkspaceRoot = options.workspaceRoot;
		this.fileSystem = fileSystem;
	}

	getConfigFileName(): string {
		return this.configFile;
	}

	/**
	 * Resolves the workspace root and config path.
	 *
	 * Resolution order:
	 * 1. Both config and workspaceRoot set: use them directly.
	 * 2. Only config set: derive the root from the config directory.
	 * 3. Only workspaceRoot set: look for the config file there.
	 * 4. Neither set: search cwd and parents for workspace.yml.
	 */
	async discover(): Promise<Result<DiscoveryResult, AppError>> {
		if (this.providedConfig && this.providedWorkspaceRoot) {
			const configPath = resolve(this.providedWorkspaceRoot, this.providedConfig);
			return Result.ok({
				workspaceRoot: this.providedWorkspaceRoot,
				configPath,
			});
		}

		if (this.providedConfig) {
			const configPath = resolve(this.providedConfig);
			const configDir = dirname(configPath);
			return Result.ok({
				workspaceRoot: configDir,
				configPath,
			});
		}

		if (this.providedWorkspaceRoot) {
			const workspaceRoot = resolve(this.providedWorkspaceRoot);
			const configPath = join(workspaceRoot, this.configFile);

			const rootCheck = await this.fileSystem.isDir(workspaceRoot);
			if (!rootCheck.ok) {
				return Result.error(
					new AppError(AppErrorCode.PATH_INVALID, `Workspace root is not a valid directory: ${workspaceRoot}`, { cause: rootCheck.error }),
				);
			}

			return Result.ok({
				workspaceRoot,
				configPath,
			});
		}

		return this.searchParentDirs(this.startDir, 0);
	}

	async configExistsAt(path: string): Promise<Result<boolean, AppError>> {
		const configPath = join(path, this.configFile);

		const stat = await Result.fromAsyncCatching(() => Deno.stat(configPath));

		if (!stat.ok) {
			if (stat.error instanceof Deno.errors.NotFound) {
				return Result.ok(false);
			}
			return Result.error(
				new AppError(AppErrorCode.INTERNAL, "Failed to check if config file exists", { cause: stat.error as Error }),
			);
		}

		return Result.ok(stat.value.isFile);
	}

	private async searchParentDirs(currentDir: string, depth: number): Promise<Result<DiscoveryResult, AppError>> {
		if (depth >= WorkspaceDiscovery.MAX_DEPTH) {
			return Result.error(
				new AppError(
					AppErrorCode.CONFIG_NOT_FOUND,
					`Reached maximum search depth (${WorkspaceDiscovery.MAX_DEPTH}) while looking for ${this.configFile}`,
				),
			);
		}

		const startDirValid = await this.fileSystem.isDir(currentDir);
		if (!startDirValid.ok) {
			return Result.error(
				new AppError(AppErrorCode.PATH_INVALID, `Starting directory is not valid: ${currentDir}`, { cause: startDirValid.error }),
			);
		}

		const exists = await this.configExistsAt(currentDir);
		if (!exists.ok) {
			return Result.error(exists.error);
		}

		if (exists.value) {
			return Result.ok({
				workspaceRoot: currentDir,
				configPath: join(currentDir, this.configFile),
			});
		}

		const parentDir = dirname(currentDir);

		const parentValid = await this.fileSystem.isDir(parentDir);
		if (!parentValid.ok) {
			return Result.error(
				new AppError(
					AppErrorCode.CONFIG_NOT_FOUND,
					`Reached filesystem root without finding ${this.configFile}. Searched from: ${this.startDir}`,
				),
			);
		}

		if (parentDir === currentDir || parentDir === ".") {
			return Result.error(
				new AppError(
					AppErrorCode.CONFIG_NOT_FOUND,
					`Reached filesystem root without finding ${this.configFile}. Searched from: ${this.startDir}`,
				),
			);
		}

		return this.searchParentDirs(parentDir, depth + 1);
	}
}
