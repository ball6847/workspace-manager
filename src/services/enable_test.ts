import { assert, assertEquals } from "@std/assert";
import { Result } from "typescript-result";
import { AppError, AppErrorCode, isAppError } from "../libs/app-error.ts";
import type { ConfigStore } from "../ports/config-store.ts";
import type { WorkspaceDiscoveryOptions, WorkspaceDiscoveryPort } from "../ports/workspace-discovery.ts";
import { FakeConfigStore, FakeDiscovery } from "../testing/fakes.ts";
import type { WorkspaceConfig } from "../types/config.ts";
import { EnableService, type EnableServiceDeps } from "./enable.ts";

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

	const deps: EnableServiceDeps = {
		createDiscovery: (_options: WorkspaceDiscoveryOptions): WorkspaceDiscoveryPort => discovery,
		createConfigStore: (_configPath: string): ConfigStore => configStore,
	};

	return {
		service: new EnableService(deps),
		configStore,
		discovery,
	};
}

Deno.test("TC-E001: enable happy path — enables a disabled workspace", async () => {
	const config: WorkspaceConfig = {
		workspaces: [
			{ url: "git@github.com:user/repo.git", path: "repo", branch: "main", isGolang: false, active: false },
		],
	};
	const { service, configStore } = makeDeps(config);

	const result = await service.enablePaths({ paths: ["repo"] });

	assert(result.ok);
	if (result.ok) {
		assertEquals(result.value.changed, true);
		assertEquals(result.value.enabledPaths, ["repo"]);
		assertEquals(result.value.disabledPaths, []);
		assertEquals(result.value.workspaceRoot, workspaceRoot);
		assertEquals(result.value.configPath, configPath);
	}
	assertEquals(configStore.writes.length, 1);
	assertEquals(configStore.writes[0].workspaces[0].active, true);
});

Deno.test("TC-E002: enable discovery error propagates — config not found", async () => {
	const discovery = new FakeDiscovery(Result.error(new AppError(AppErrorCode.CONFIG_NOT_FOUND, "not found")));
	const { service } = makeDeps({ workspaces: [] }, { discovery });

	const result = await service.enablePaths({ paths: ["repo"] });

	assert(!result.ok);
	if (!result.ok) {
		assert(isAppError(result.error));
		assertEquals(result.error.code, AppErrorCode.CONFIG_NOT_FOUND);
	}
});

Deno.test("TC-E003: enable with empty workspaces — changed false, no write", async () => {
	const config: WorkspaceConfig = { workspaces: [] };
	const { service, configStore } = makeDeps(config);

	const result = await service.enablePaths({ paths: ["repo"] });

	assert(result.ok);
	if (result.ok) {
		assertEquals(result.value.changed, false);
		assertEquals(result.value.enabledPaths, []);
		assertEquals(result.value.disabledPaths, []);
	}
	assertEquals(configStore.writes.length, 0);
});

Deno.test("TC-E004: enable already-active workspace — no change, no write", async () => {
	const config: WorkspaceConfig = {
		workspaces: [
			{ url: "git@github.com:user/repo.git", path: "repo", branch: "main", isGolang: false, active: true },
		],
	};
	const { service, configStore } = makeDeps(config);

	const result = await service.enablePaths({ paths: ["repo"] });

	assert(result.ok);
	if (result.ok) {
		assertEquals(result.value.changed, false);
		assertEquals(result.value.enabledPaths, []);
		assertEquals(result.value.disabledPaths, []);
	}
	assertEquals(configStore.writes.length, 0);
});

Deno.test("TC-E005: enable disables a workspace not in paths", async () => {
	const config: WorkspaceConfig = {
		workspaces: [
			{ url: "git@github.com:user/repo.git", path: "repo", branch: "main", isGolang: false, active: true },
		],
	};
	const { service, configStore } = makeDeps(config);

	const result = await service.enablePaths({ paths: [] });

	assert(result.ok);
	if (result.ok) {
		assertEquals(result.value.changed, true);
		assertEquals(result.value.enabledPaths, []);
		assertEquals(result.value.disabledPaths, ["repo"]);
	}
	assertEquals(configStore.writes.length, 1);
	assertEquals(configStore.writes[0].workspaces[0].active, false);
});

Deno.test("TC-E006: enable config write failure propagates", async () => {
	const config: WorkspaceConfig = {
		workspaces: [
			{ url: "git@github.com:user/repo.git", path: "repo", branch: "main", isGolang: false, active: false },
		],
	};
	const configStore = new FailingWriteConfigStore(configPath, config);
	const { service } = makeDeps(config, { configStore });

	const result = await service.enablePaths({ paths: ["repo"] });

	assert(!result.ok);
	if (!result.ok) {
		assert(isAppError(result.error));
		assertEquals(result.error.code, AppErrorCode.CONFIG_WRITE_FAILED);
	}
});

Deno.test("TC-E007: enable mixed — enables one, disables another", async () => {
	const config: WorkspaceConfig = {
		workspaces: [
			{ url: "git@github.com:user/repo-a.git", path: "repo-a", branch: "main", isGolang: false, active: false },
			{ url: "git@github.com:user/repo-b.git", path: "repo-b", branch: "main", isGolang: false, active: true },
		],
	};
	const { service, configStore } = makeDeps(config);

	const result = await service.enablePaths({ paths: ["repo-a"] });

	assert(result.ok);
	if (result.ok) {
		assertEquals(result.value.changed, true);
		assertEquals(result.value.enabledPaths, ["repo-a"]);
		assertEquals(result.value.disabledPaths, ["repo-b"]);
	}
	assertEquals(configStore.writes.length, 1);
	assertEquals(configStore.writes[0].workspaces[0].active, true);
	assertEquals(configStore.writes[0].workspaces[1].active, false);
});

Deno.test("TC-E008: enable unknown path in input is silently ignored", async () => {
	const config: WorkspaceConfig = {
		workspaces: [
			{ url: "git@github.com:user/repo.git", path: "repo", branch: "main", isGolang: false, active: true },
		],
	};
	const { service, configStore } = makeDeps(config);

	const result = await service.enablePaths({ paths: ["repo", "nonexistent"] });

	assert(result.ok);
	if (result.ok) {
		assertEquals(result.value.changed, false);
	}
	assertEquals(configStore.writes.length, 0);
});
