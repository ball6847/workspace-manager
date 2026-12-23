import { assert, assertEquals, assertFalse } from "@std/assert";
import { join } from "@std/path";
import { Result } from "typescript-result";
import { AppError, AppErrorCode, isAppError } from "../libs/app-error.ts";
import type { ConfigStore } from "../ports/config-store.ts";
import type { GitPort, GitPortFactory } from "../ports/git.ts";
import type { WorkspaceDiscoveryOptions, WorkspaceDiscoveryPort } from "../ports/workspace-discovery.ts";
import { FakeConfigStore, FakeDiscovery, FakeFileSystem, FakeGit, type FakeGitState } from "../testing/fakes.ts";
import type { WorkspaceConfig } from "../types/config.ts";
import { SaveService, type SaveServiceDeps } from "./save.ts";

const workspaceRoot = "/ws";
const configPath = "/ws/workspace.yml";

class FailingWriteConfigStore extends FakeConfigStore {
	override writeConfig(_config: WorkspaceConfig): Promise<Result<void, AppError>> {
		return Promise.resolve(Result.error(new AppError(AppErrorCode.CONFIG_WRITE_FAILED, "config write failed")));
	}
}

function makeDeps(
	config: WorkspaceConfig,
	options: {
		fs?: FakeFileSystem;
		discovery?: WorkspaceDiscoveryPort;
		configStore?: FakeConfigStore;
		gitStates?: Record<string, FakeGitState>;
	} = {},
) {
	const discovery = options.discovery ?? new FakeDiscovery(Result.ok({ workspaceRoot, configPath }));
	const configStore = options.configStore ?? new FakeConfigStore(configPath, config);
	const fileSystem = options.fs ?? new FakeFileSystem();

	const gitInstances = new Map<string, FakeGit>();
	for (const [cwd, state] of Object.entries(options.gitStates ?? {})) {
		gitInstances.set(cwd, new FakeGit(state));
	}
	const gitFactory: GitPortFactory = (cwd: string): GitPort => {
		let git = gitInstances.get(cwd);
		if (!git) {
			git = new FakeGit();
			gitInstances.set(cwd, git);
		}
		return git;
	};

	const deps: SaveServiceDeps = {
		createDiscovery: (_options: WorkspaceDiscoveryOptions): WorkspaceDiscoveryPort => discovery,
		createConfigStore: (_configPath: string): ConfigStore => configStore,
		gitFactory,
		fileSystem,
	};

	return {
		service: new SaveService(deps),
		configStore,
		fileSystem,
		getGit: (cwd: string) => gitInstances.get(cwd),
	};
}

Deno.test("TC-S001: happy path — branch change detected, config updated and written", async () => {
	const repoPath = join(workspaceRoot, "repo-a");
	const fs = new FakeFileSystem();
	fs.dirs.add(repoPath);
	const config: WorkspaceConfig = {
		workspaces: [
			{ url: "git@example.com:a/r1.git", path: "repo-a", branch: "main", isGolang: false, active: true },
		],
	};
	const { service, configStore } = makeDeps(config, {
		fs,
		gitStates: { [repoPath]: { currentBranch: "feature/x", isRepo: true } },
	});

	const result = await service.run({});

	assert(result.ok);
	if (result.ok) {
		assertEquals(result.value.workspaceRoot, workspaceRoot);
		assertEquals(result.value.configPath, configPath);
		assertEquals(result.value.updatedCount, 1);
		assertEquals(result.value.errorCount, 0);
		assertEquals(result.value.changes, [{ path: "repo-a", oldBranch: "main", newBranch: "feature/x" }]);
	}
	assertEquals(configStore.writes.length, 1);
	assertEquals(configStore.writes[0].workspaces[0].branch, "feature/x");
});

Deno.test("TC-S002: branches already in sync — no config write", async () => {
	const repoPath = join(workspaceRoot, "repo-a");
	const fs = new FakeFileSystem();
	fs.dirs.add(repoPath);
	const config: WorkspaceConfig = {
		workspaces: [
			{ url: "git@example.com:a/r1.git", path: "repo-a", branch: "main", isGolang: false, active: true },
		],
	};
	const { service, configStore } = makeDeps(config, {
		fs,
		gitStates: { [repoPath]: { currentBranch: "main", isRepo: true } },
	});

	const result = await service.run({});

	assert(result.ok);
	if (result.ok) {
		assertEquals(result.value.updatedCount, 0);
		assertEquals(result.value.errorCount, 0);
		assertEquals(result.value.changes, []);
	}
	assertEquals(configStore.writes.length, 0);
});

Deno.test("TC-S003: discovery error (config not found) propagates", async () => {
	const discovery = new FakeDiscovery(Result.error(new AppError(AppErrorCode.CONFIG_NOT_FOUND, "config not found")));
	const { service } = makeDeps({ workspaces: [] }, { discovery });

	const result = await service.run({});

	assertFalse(result.ok);
	if (!result.ok) {
		assert(isAppError(result.error));
		assertEquals(result.error.code, AppErrorCode.CONFIG_NOT_FOUND);
	}
});

Deno.test("TC-S004: workspace is not a git repo — counted as error, run continues", async () => {
	const repoPath = join(workspaceRoot, "repo-a");
	const fs = new FakeFileSystem();
	fs.dirs.add(repoPath);
	const config: WorkspaceConfig = {
		workspaces: [
			{ url: "git@example.com:a/r1.git", path: "repo-a", branch: "main", isGolang: false, active: true },
		],
	};
	const { service, configStore } = makeDeps(config, {
		fs,
		gitStates: { [repoPath]: { isRepo: false } },
	});

	const result = await service.run({});

	assert(result.ok);
	if (result.ok) {
		assertEquals(result.value.updatedCount, 0);
		assertEquals(result.value.errorCount, 1);
	}
	assertEquals(configStore.writes.length, 0);
});

Deno.test("TC-S005: workspace directory missing — counted as error, git never touched", async () => {
	const repoPath = join(workspaceRoot, "repo-a");
	const config: WorkspaceConfig = {
		workspaces: [
			{ url: "git@example.com:a/r1.git", path: "repo-a", branch: "main", isGolang: false, active: true },
		],
	};
	const { service, getGit } = makeDeps(config);

	const result = await service.run({});

	assert(result.ok);
	if (result.ok) {
		assertEquals(result.value.updatedCount, 0);
		assertEquals(result.value.errorCount, 1);
	}
	assertEquals(getGit(repoPath), undefined);
});

Deno.test("TC-S006: config write failure propagates as CONFIG_WRITE_FAILED", async () => {
	const repoPath = join(workspaceRoot, "repo-a");
	const fs = new FakeFileSystem();
	fs.dirs.add(repoPath);
	const config: WorkspaceConfig = {
		workspaces: [
			{ url: "git@example.com:a/r1.git", path: "repo-a", branch: "main", isGolang: false, active: true },
		],
	};
	const configStore = new FailingWriteConfigStore(configPath, config);
	const { service } = makeDeps(config, {
		fs,
		configStore,
		gitStates: { [repoPath]: { currentBranch: "feature/x", isRepo: true } },
	});

	const result = await service.run({});

	assertFalse(result.ok);
	if (!result.ok) {
		assert(isAppError(result.error));
		assertEquals(result.error.code, AppErrorCode.CONFIG_WRITE_FAILED);
	}
});

Deno.test("TC-S007: detached HEAD with unresolvable branch — getCurrentBranch failure counted, others still saved", async () => {
	const repoAPath = join(workspaceRoot, "repo-a");
	const repoBPath = join(workspaceRoot, "repo-b");
	const fs = new FakeFileSystem();
	fs.dirs.add(repoAPath);
	fs.dirs.add(repoBPath);
	const config: WorkspaceConfig = {
		workspaces: [
			{ url: "git@example.com:a/r1.git", path: "repo-a", branch: "main", isGolang: false, active: true },
			{ url: "git@example.com:a/r2.git", path: "repo-b", branch: "main", isGolang: false, active: true },
		],
	};
	const { service, configStore } = makeDeps(config, {
		fs,
		gitStates: {
			[repoAPath]: { isDetached: true, failNextMethods: ["getCurrentBranch"] },
			[repoBPath]: { currentBranch: "feature/x", isRepo: true },
		},
	});

	const result = await service.run({});

	assert(result.ok);
	if (result.ok) {
		assertEquals(result.value.updatedCount, 1);
		assertEquals(result.value.errorCount, 1);
		assertEquals(result.value.changes, [{ path: "repo-b", oldBranch: "main", newBranch: "feature/x" }]);
	}
	assertEquals(configStore.writes.length, 1);
	assertEquals(configStore.writes[0].workspaces[1].branch, "feature/x");
});

Deno.test("TC-S008: no active workspaces — zeroed report, no write", async () => {
	const config: WorkspaceConfig = {
		workspaces: [
			{ url: "git@example.com:a/r1.git", path: "repo-a", branch: "main", isGolang: false, active: false },
		],
	};
	const { service, configStore } = makeDeps(config);

	const result = await service.run({});

	assert(result.ok);
	if (result.ok) {
		assertEquals(result.value.updatedCount, 0);
		assertEquals(result.value.errorCount, 0);
		assertEquals(result.value.changes, []);
	}
	assertEquals(configStore.writes.length, 0);
});
