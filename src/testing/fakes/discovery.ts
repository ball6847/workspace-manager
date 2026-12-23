import { Result } from "typescript-result";
import { AppError } from "../../libs/app-error.ts";
import type { DiscoveryResult, WorkspaceDiscoveryPort } from "../../ports/workspace-discovery.ts";

export class FakeDiscovery implements WorkspaceDiscoveryPort {
	constructor(private readonly result: Result<DiscoveryResult, AppError>) {}

	discover(): Promise<Result<DiscoveryResult, AppError>> {
		return Promise.resolve(this.result);
	}

	configExistsAt(_path: string): Promise<Result<boolean, AppError>> {
		return Promise.resolve(Result.ok(true));
	}

	getConfigFileName(): string {
		return "workspace.yml";
	}
}
