import { assert, assertEquals, assertFalse } from "@std/assert";
import { join } from "@std/path";
import { Result } from "typescript-result";
import { AppError, AppErrorCode, isAppError } from "../libs/app-error.ts";
import type { ConfigStore } from "../ports/config-store.ts";
import type { GitPort, GitPortFactory } from "../ports/git.ts";
import type { WorkspaceDiscoveryOptions, WorkspaceDiscoveryPort } from "../ports/workspace-discovery.ts";
import { FakeConfigStore, FakeDiscovery, FakeFileSystem, FakeGit, type FakeGitState } from "../testing/fakes.ts";
import type { WorkspaceConfig } from "../types/config.ts";
import { UpdateService, type UpdateServiceDeps } from "./update.ts";

const workspaceRoot = "/ws";
const configPath = "/ws/workspace.yml";

function makeDeps(
	config: WorkspaceConfig,
	options: {
		fs?: FakeFileSystem;
		discovery?: WorkspaceDiscoveryPort;
		gitStates?: Record<string, FakeGitState>;
	} = {},
) {
	const discovery = options.discovery ?? new FakeDiscovery(Result.ok({ workspaceRoot, configPath }));
	const configStore = new FakeConfigStore(configPath, config);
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

	const deps: UpdateServiceDeps = {
		createDiscovery: (_options: WorkspaceDiscoveryOptions): WorkspaceDiscoveryPort => discovery,
		createConfigStore: (_configPath: string): ConfigStore => configStore,
		gitFactory,
		fileSystem,
	};

	return {
		service: new UpdateService(deps),
		getGit: (cwd: string) => gitInstances.get(cwd),
	};
}

Deno.test("TC-UP001: happy path — all active workspaces checked out, fetched and pulled", async () => {
	const repoAPath = join(workspaceRoot, "repo-a");
	const repoBPath = join(workspaceRoot, "repo-b");
	const fs = new FakeFileSystem();
	fs.dirs.add(repoAPath);
	fs.dirs.add(repoBPath);
	const config: WorkspaceConfig = {
		workspaces: [
			{ url: "git@example.com:a/ra.git", path: "repo-a", branch: "main", isGolang: false, active: true },
			{ url: "git@example.com:a/rb.git", path: "repo-b", branch: "develop", isGolang: false, active: true },
			{ url: "git@example.com:a/rc.git", path: "repo-c", branch: "main", isGolang: false, active: false },
		],
	};
	const { service, getGit } = makeDeps(config, { fs });

	const result = await service.run({ concurrency: 4 });

	assert(result.ok);
	const gitA = getGit(repoAPath);
	if (!gitA) throw new Error("Expected git instance for repo-a");
	assertEquals(gitA.calls.map((c) => c.method), ["checkoutBranch", "isWorkingDirectoryClean", "fetch", "pullOriginBranch"]);
	assertEquals(gitA.calls[0].args, ["main"]);
	assertEquals(gitA.calls[3].args, ["main"]);
	const gitB = getGit(repoBPath);
	if (!gitB) throw new Error("Expected git instance for repo-b");
	assertEquals(gitB.calls.map((c) => c.method), ["checkoutBranch", "isWorkingDirectoryClean", "fetch", "pullOriginBranch"]);
	assertEquals(gitB.calls[0].args, ["develop"]);
	assertEquals(getGit(join(workspaceRoot, "repo-c")), undefined);
});

Deno.test("TC-UP002: discovery error (config not found) propagates", async () => {
	const discovery = new FakeDiscovery(Result.error(new AppError(AppErrorCode.CONFIG_NOT_FOUND, "config not found")));
	const { service } = makeDeps({ workspaces: [] }, { discovery });

	const result = await service.run({ concurrency: 4 });

	assertFalse(result.ok);
	if (!result.ok) {
		assert(isAppError(result.error));
		assertEquals(result.error.code, AppErrorCode.CONFIG_NOT_FOUND);
	}
});

Deno.test("TC-UP003: checkout failure on one workspace — others still updated, error returned", async () => {
	const repoAPath = join(workspaceRoot, "repo-a");
	const repoBPath = join(workspaceRoot, "repo-b");
	const fs = new FakeFileSystem();
	fs.dirs.add(repoAPath);
	fs.dirs.add(repoBPath);
	const config: WorkspaceConfig = {
		workspaces: [
			{ url: "git@example.com:a/ra.git", path: "repo-a", branch: "main", isGolang: false, active: true },
			{ url: "git@example.com:a/rb.git", path: "repo-b", branch: "develop", isGolang: false, active: true },
		],
	};
	const { service, getGit } = makeDeps(config, { fs, gitStates: { [repoAPath]: {}, [repoBPath]: {} } });
	const gitA = getGit(repoAPath);
	if (!gitA) throw new Error("Expected git instance for repo-a");
	gitA.failNextFor("checkoutBranch", new AppError(AppErrorCode.CHECKOUT_FAILED, "checkout boom"));

	const result = await service.run({ concurrency: 2 });

	assertFalse(result.ok);
	if (!result.ok) {
		assert(isAppError(result.error));
		assertEquals(result.error.code, AppErrorCode.CHECKOUT_FAILED);
	}
	assertEquals(gitA.calls.map((c) => c.method), ["checkoutBranch"]);
	const gitB = getGit(repoBPath);
	if (!gitB) throw new Error("Expected git instance for repo-b");
	assertEquals(gitB.calls.map((c) => c.method), ["checkoutBranch", "isWorkingDirectoryClean", "fetch", "pullOriginBranch"]);
	assertEquals(gitB.calls[3].args, ["develop"]);
});

Deno.test("TC-UP004: dirty workspace — stashes before fetch/pull and pops after", async () => {
	const repoPath = join(workspaceRoot, "repo-a");
	const fs = new FakeFileSystem();
	fs.dirs.add(repoPath);
	const config: WorkspaceConfig = {
		workspaces: [
			{ url: "git@example.com:a/r1.git", path: "repo-a", branch: "main", isGolang: false, active: true },
		],
	};
	const { service, getGit } = makeDeps(config, {
		fs,
		gitStates: { [repoPath]: { isClean: false } },
	});

	const result = await service.run({ concurrency: 4 });

	assert(result.ok);
	const git = getGit(repoPath);
	if (!git) throw new Error("Expected git instance for repo-a");
	assertEquals(git.calls.map((c) => c.method), ["checkoutBranch", "isWorkingDirectoryClean", "stash", "fetch", "pullOriginBranch", "stashPop"]);
	assertEquals(git.calls[2].args, ["workspace-manager auto-stash before update"]);
});

Deno.test("TC-UP005: detached HEAD — checkout re-attaches branch and update proceeds", async () => {
	const repoPath = join(workspaceRoot, "repo-a");
	const fs = new FakeFileSystem();
	fs.dirs.add(repoPath);
	const config: WorkspaceConfig = {
		workspaces: [
			{ url: "git@example.com:a/r1.git", path: "repo-a", branch: "main", isGolang: false, active: true },
		],
	};
	const repoState: FakeGitState = { isDetached: true, currentBranch: "main" };
	const { service, getGit } = makeDeps(config, {
		fs,
		gitStates: { [repoPath]: repoState },
	});

	const result = await service.run({ concurrency: 4 });

	assert(result.ok);
	const git = getGit(repoPath);
	if (!git) throw new Error("Expected git instance for repo-a");
	assertEquals(git.calls.map((c) => c.method), ["checkoutBranch", "isWorkingDirectoryClean", "fetch", "pullOriginBranch"]);
	assertEquals(repoState.isDetached, false);
	assertEquals(repoState.currentBranch, "main");
});

Deno.test("TC-UP006: concurrency 1 — failure stops starting remaining workspaces", async () => {
	const repoAPath = join(workspaceRoot, "repo-a");
	const repoBPath = join(workspaceRoot, "repo-b");
	const fs = new FakeFileSystem();
	fs.dirs.add(repoAPath);
	fs.dirs.add(repoBPath);
	const config: WorkspaceConfig = {
		workspaces: [
			{ url: "git@example.com:a/ra.git", path: "repo-a", branch: "main", isGolang: false, active: true },
			{ url: "git@example.com:a/rb.git", path: "repo-b", branch: "main", isGolang: false, active: true },
		],
	};
	const { service, getGit } = makeDeps(config, { fs, gitStates: { [repoAPath]: {}, [repoBPath]: {} } });
	const gitA = getGit(repoAPath);
	if (!gitA) throw new Error("Expected git instance for repo-a");
	gitA.failNextFor("checkoutBranch", new AppError(AppErrorCode.CHECKOUT_FAILED, "checkout boom"));

	const result = await service.run({ concurrency: 1 });

	assertFalse(result.ok);
	if (!result.ok) {
		assert(isAppError(result.error));
		assertEquals(result.error.code, AppErrorCode.CHECKOUT_FAILED);
	}
	assertEquals(gitA.calls.map((c) => c.method), ["checkoutBranch"]);
	const gitB = getGit(repoBPath);
	if (!gitB) throw new Error("Expected git instance for repo-b");
	assertEquals(gitB.calls.length, 0);
});

Deno.test("TC-UP007: missing workspace directory — skipped, run still succeeds", async () => {
	const repoPath = join(workspaceRoot, "repo-a");
	const config: WorkspaceConfig = {
		workspaces: [
			{ url: "git@example.com:a/r1.git", path: "repo-a", branch: "main", isGolang: false, active: true },
		],
	};
	const { service, getGit } = makeDeps(config);

	const result = await service.run({ concurrency: 4 });

	assert(result.ok);
	const git = getGit(repoPath);
	if (!git) throw new Error("Expected git instance for repo-a");
	assertEquals(git.calls.length, 0);
});

Deno.test("TC-UP008: stash pop failure — warning only, update still succeeds", async () => {
	const repoPath = join(workspaceRoot, "repo-a");
	const fs = new FakeFileSystem();
	fs.dirs.add(repoPath);
	const config: WorkspaceConfig = {
		workspaces: [
			{ url: "git@example.com:a/r1.git", path: "repo-a", branch: "main", isGolang: false, active: true },
		],
	};
	const { service, getGit } = makeDeps(config, {
		fs,
		gitStates: { [repoPath]: { isClean: false, failNextMethods: ["stashPop"] } },
	});

	const result = await service.run({ concurrency: 4 });

	assert(result.ok);
	const git = getGit(repoPath);
	if (!git) throw new Error("Expected git instance for repo-a");
	assertEquals(git.calls.map((c) => c.method), ["checkoutBranch", "isWorkingDirectoryClean", "stash", "fetch", "pullOriginBranch", "stashPop"]);
});
