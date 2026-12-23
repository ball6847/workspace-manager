import { assert, assertEquals } from "@std/assert";
import { Result } from "typescript-result";
import { AppError, AppErrorCode, isAppError } from "../libs/app-error.ts";
import type { ConfigStore } from "../ports/config-store.ts";
import type { WorkspaceDiscoveryOptions, WorkspaceDiscoveryPort } from "../ports/workspace-discovery.ts";
import { FakeConfigStore, FakeDiscovery } from "../testing/fakes.ts";
import type { WorkspaceConfig } from "../types/config.ts";
import { AddService, type AddServiceDeps } from "./add.ts";

const workspaceRoot = "/ws";
const configPath = "/ws/workspace.yml";

class FailingWriteConfigStore extends FakeConfigStore {
	override writeConfig(_config: WorkspaceConfig): Promise<Result<void, AppError>> {
		return Promise.resolve(Result.error(new AppError(AppErrorCode.CONFIG_WRITE_FAILED, "write failed")));
	}
}

function makeDeps(
	config: WorkspaceConfig,
	options: { discovery?: WorkspaceDiscoveryPort; configStore?: FakeConfigStore } = {},
) {
	const discovery = options.discovery ?? new FakeDiscovery(Result.ok({ workspaceRoot, configPath }));
	const configStore = options.configStore ?? new FakeConfigStore(configPath, config);

	const deps: AddServiceDeps = {
		createDiscovery: (_options: WorkspaceDiscoveryOptions): WorkspaceDiscoveryPort => discovery,
		createConfigStore: (_configPath: string): ConfigStore => configStore,
	};

	return {
		service: new AddService(deps),
		configStore,
		discovery,
	};
}

Deno.test("TC-A001: add happy path — adds workspace with explicit path", async () => {
	const config: WorkspaceConfig = { workspaces: [] };
	const { service, configStore } = makeDeps(config);

	const result = await service.add({ repo: "git@github.com:user/repo.git", path: "projects/repo" });

	assert(result.ok);
	if (result.ok) {
		assertEquals(result.value.added, true);
		assertEquals(result.value.alreadyExisted, false);
		assertEquals(result.value.workspacePath, "projects/repo");
		assertEquals(result.value.workspaceRoot, workspaceRoot);
		assertEquals(result.value.configPath, configPath);
	}
	assertEquals(configStore.writes.length, 1);
	const written = configStore.writes[0];
	assertEquals(written.workspaces.length, 1);
	assertEquals(written.workspaces[0].url, "git@github.com:user/repo.git");
	assertEquals(written.workspaces[0].path, "projects/repo");
	assertEquals(written.workspaces[0].branch, "main");
	assertEquals(written.workspaces[0].isGolang, false);
	assertEquals(written.workspaces[0].active, true);
});

Deno.test("TC-A002: add happy path — derives path from repo URL when not provided", async () => {
	const config: WorkspaceConfig = { workspaces: [] };
	const { service, configStore } = makeDeps(config);

	const result = await service.add({ repo: "git@github.com:user/my-repo.git" });

	assert(result.ok);
	if (result.ok) {
		assertEquals(result.value.added, true);
		assertEquals(result.value.workspacePath, "my-repo");
	}
	assertEquals(configStore.writes.length, 1);
	assertEquals(configStore.writes[0].workspaces[0].path, "my-repo");
});

Deno.test("TC-A003: add discovery error propagates — config not found", async () => {
	const discovery = new FakeDiscovery(Result.error(new AppError(AppErrorCode.CONFIG_NOT_FOUND, "not found")));
	const { service } = makeDeps({ workspaces: [] }, { discovery });

	const result = await service.add({ repo: "git@github.com:user/repo.git" });

	assert(!result.ok);
	if (!result.ok) {
		assert(isAppError(result.error));
		assertEquals(result.error.code, AppErrorCode.CONFIG_NOT_FOUND);
	}
});

Deno.test("TC-A004: add duplicate by path — returns alreadyExisted, no write", async () => {
	const config: WorkspaceConfig = {
		workspaces: [
			{ url: "git@github.com:user/existing.git", path: "projects/repo", branch: "main", isGolang: false, active: true },
		],
	};
	const { service, configStore } = makeDeps(config);

	const result = await service.add({ repo: "git@github.com:user/other.git", path: "projects/repo" });

	assert(result.ok);
	if (result.ok) {
		assertEquals(result.value.added, false);
		assertEquals(result.value.alreadyExisted, true);
		assertEquals(result.value.workspacePath, "projects/repo");
	}
	assertEquals(configStore.writes.length, 0);
});

Deno.test("TC-A005: add duplicate by URL — returns alreadyExisted, no write", async () => {
	const config: WorkspaceConfig = {
		workspaces: [
			{ url: "git@github.com:user/repo.git", path: "projects/existing", branch: "main", isGolang: false, active: true },
		],
	};
	const { service, configStore } = makeDeps(config);

	const result = await service.add({ repo: "git@github.com:user/repo.git", path: "projects/new-path" });

	assert(result.ok);
	if (result.ok) {
		assertEquals(result.value.added, false);
		assertEquals(result.value.alreadyExisted, true);
	}
	assertEquals(configStore.writes.length, 0);
});

Deno.test("TC-A006: add config write failure propagates", async () => {
	const configStore = new FailingWriteConfigStore(configPath, { workspaces: [] });
	const { service } = makeDeps({ workspaces: [] }, { configStore });

	const result = await service.add({ repo: "git@github.com:user/repo.git" });

	assert(!result.ok);
	if (!result.ok) {
		assert(isAppError(result.error));
		assertEquals(result.error.code, AppErrorCode.CONFIG_WRITE_FAILED);
	}
});

Deno.test("TC-A007: add respects custom branch and isGolang", async () => {
	const config: WorkspaceConfig = { workspaces: [] };
	const { service, configStore } = makeDeps(config);

	const result = await service.add({ repo: "git@github.com:user/go-repo.git", branch: "develop", isGolang: true });

	assert(result.ok);
	assertEquals(configStore.writes.length, 1);
	const written = configStore.writes[0].workspaces[0];
	assertEquals(written.branch, "develop");
	assertEquals(written.isGolang, true);
});

Deno.test("TC-A008: add appends to existing workspaces", async () => {
	const config: WorkspaceConfig = {
		workspaces: [
			{ url: "git@github.com:user/existing.git", path: "existing", branch: "main", isGolang: false, active: true },
		],
	};
	const { service, configStore } = makeDeps(config);

	const result = await service.add({ repo: "git@github.com:user/new.git", path: "new" });

	assert(result.ok);
	assertEquals(configStore.writes.length, 1);
	assertEquals(configStore.writes[0].workspaces.length, 2);
	assertEquals(configStore.writes[0].workspaces[0].path, "existing");
	assertEquals(configStore.writes[0].workspaces[1].path, "new");
});
