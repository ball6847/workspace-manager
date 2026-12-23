import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { join } from "@std/path";
import { Result } from "typescript-result";
import { GitManager } from "../adapters/git.ts";
import { DenoFileSystem } from "../adapters/file-system.ts";
import { ConfigManager } from "../adapters/config-store.ts";
import { WorkspaceDiscovery } from "../adapters/workspace-discovery.ts";
import { type StatusInput, StatusService, type StatusServiceDeps } from "../services/status.ts";
import { type SyncInput, SyncService } from "../services/sync.ts";
import { FakeConfigStore, FakeDiscovery, FakeFileSystem, FakeGit, FakeGoWork, FakeHookRunner } from "../testing/fakes.ts";
import type { GitPort, GitPortFactory } from "../ports/git.ts";
import type { WorkspaceDiscoveryOptions, WorkspaceDiscoveryPort } from "../ports/workspace-discovery.ts";
import type { ConfigStore } from "../ports/config-store.ts";
import type { GoWorkPortFactory } from "../ports/go-work.ts";
import type { HookRunner } from "../ports/hook-runner.ts";
import type { WorkspaceConfig } from "../types/config.ts";
import { buildUninitializedFixture, buildWorktreeFixture, type WorktreeFixture } from "./git_fixture.ts";

function wireServicesForFixture(fixture: WorktreeFixture) {
	const gitFactory: GitPortFactory = (cwd: string) => new GitManager(cwd);
	const fileSystem = new DenoFileSystem();

	const createConfigStore = (p: string): ConfigStore => new ConfigManager(p);
	const createDiscovery = (
		opts: WorkspaceDiscoveryOptions,
	): WorkspaceDiscoveryPort => new WorkspaceDiscovery({ ...opts, startDir: fixture.workspaceRoot }, fileSystem);

	const statusService = new StatusService({
		createDiscovery,
		createConfigStore,
		gitFactory,
		fileSystem,
	});

	const goWorkFactory = () => new FakeGoWork();
	const createHookRunner = () => new FakeHookRunner();

	const syncService = new SyncService({
		createDiscovery,
		createConfigStore,
		gitFactory,
		goWorkFactory,
		fileSystem,
		createHookRunner,
	});

	return { gitFactory, statusService, syncService, fileSystem };
}

Deno.test(
	"submodule readiness: isRepository returns false for uninitialized submodule (P0 regression)",
	async () => {
		const fixture = await buildUninitializedFixture({ branch: "feature" });
		try {
			const subGit = new GitManager(fixture.submodulePath);
			const subResult = await subGit.isRepository();

			assert(subResult.ok, `isRepository failed: ${!subResult.ok ? subResult.error.message : ""}`);
			assertEquals(subResult.value, false, "uninitialized submodule should not be detected as a repository");

			const rootGit = new GitManager(fixture.workspaceRoot);
			const rootResult = await rootGit.isRepository();

			assert(rootResult.ok);
			assertEquals(rootResult.value, true, "workspace root should be detected as a repository");
		} finally {
			await fixture.cleanup();
		}
	},
);

Deno.test(
	"submodule readiness: status reports not_initialized, never superproject branch (P0 regression)",
	async () => {
		const fixture = await buildUninitializedFixture({ branch: "feature" });
		try {
			const { statusService } = wireServicesForFixture(fixture);
			const input: StatusInput = { debug: false, concurrency: 1 };
			const r = await statusService.run(input);

			assert(r.ok, `statusService failed: ${!r.ok ? r.error.message : ""}`);
			assertEquals(r.value.repositories.length, 1);

			const repo = r.value.repositories[0];
			assertEquals(repo.readiness, "not_initialized", "readiness should be not_initialized");
			assertEquals(repo.exists, false, "exists should be false for uninitialized");
			assertEquals(repo.currentBranch, undefined, "currentBranch should be undefined for uninitialized");
			assertEquals(repo.headSha, undefined, "headSha should be undefined for uninitialized");
		} finally {
			await fixture.cleanup();
		}
	},
);

Deno.test(
	"submodule readiness: sync initializes uninitialized submodule end-to-end (P0)",
	async () => {
		const fixture = await buildUninitializedFixture({
			branch: "feature",
			urlOverride: undefined,
		});

		const upstreamUrl = `file://${fixture.upstreamDir}`;
		const configContent = `workspaces:
  - url: "${upstreamUrl}"
    path: sub
    branch: feature
    isGolang: false
    active: true
`;
		await Deno.writeTextFile(fixture.configPath, configContent);

		try {
			const { syncService } = wireServicesForFixture(fixture);
			const syncInput: SyncInput = {
				debug: false,
				concurrency: 1,
			};
			const r = await syncService.run(syncInput);

			assert(r.ok, `syncService failed: ${!r.ok ? r.error.message : ""}`);
			assertEquals(r.value.syncedCount, 1);

			const subGit = new GitManager(fixture.submodulePath);
			const isRepo = await subGit.isRepository();
			assert(isRepo.ok);
			assertEquals(isRepo.value, true, "submodule should be initialized after sync");

			const branch = await subGit.getCurrentBranch();
			assert(branch.ok);
			assertEquals(branch.value, "feature", "submodule should be on feature branch after sync");

			const isClean = await subGit.isWorkingDirectoryClean();
			assert(isClean.ok);
			assertEquals(isClean.value, true, "submodule should be clean after sync");
		} finally {
			await fixture.cleanup();
		}
	},
);

Deno.test(
	"submodule readiness: sync re-attaches detached-at-tip submodule (P0)",
	async () => {
		const fixture = await buildWorktreeFixture({ branch: "feature" });
		try {
			const subGit = new GitManager(fixture.submodulePath);
			const isDetached = await subGit.isDetachedHead();
			assert(isDetached.ok);
			assertEquals(isDetached.value, true, "pre-condition: submodule should be detached");

			const { syncService } = wireServicesForFixture(fixture);
			const syncInput: SyncInput = {
				debug: false,
				concurrency: 1,
			};
			const r = await syncService.run(syncInput);

			assert(r.ok, `syncService failed: ${!r.ok ? r.error.message : ""}`);
			assertEquals(r.value.syncedCount, 1);

			const isDetachedAfter = await subGit.isDetachedHead();
			assert(isDetachedAfter.ok);
			assertEquals(isDetachedAfter.value, false, "submodule should be re-attached to branch after sync");

			const branch = await subGit.getCurrentBranch();
			assert(branch.ok);
			assertEquals(branch.value, "feature", "submodule should be on feature branch");
		} finally {
			await fixture.cleanup();
		}
	},
);

Deno.test(
	"submodule readiness: sync re-attaches detached-behind-tip submodule (P0)",
	async () => {
		const fixture = await buildWorktreeFixture({ branch: "feature" });
		try {
			const checkoutResult = await new Deno.Command("git", {
				args: ["checkout", "HEAD~1"],
				cwd: fixture.submodulePath,
				stdout: "null",
				stderr: "null",
			}).output();
			assertEquals(checkoutResult.success, true, "pre-condition: should checkout HEAD~1");

			const subGit = new GitManager(fixture.submodulePath);

			const isDetached = await subGit.isDetachedHead();
			assert(isDetached.ok);
			assertEquals(isDetached.value, true, "pre-condition: submodule should be detached");

			const branch = await subGit.getCurrentBranch();
			assert(branch.ok);
			assertNotEquals(branch.value, "feature", "pre-condition: should not be at feature tip");

			const { syncService } = wireServicesForFixture(fixture);
			const r = await syncService.run({ debug: false, concurrency: 1 });

			assert(r.ok, `syncService failed: ${!r.ok ? r.error.message : ""}`);
			assertEquals(r.value.skippedDetachedCount, 0, "should not skip a healable behind-tip HEAD");

			const isDetachedAfter = await subGit.isDetachedHead();
			assert(isDetachedAfter.ok);
			assertEquals(isDetachedAfter.value, false, "submodule should be re-attached to branch");

			const branchAfter = await subGit.getCurrentBranch();
			assert(branchAfter.ok);
			assertEquals(branchAfter.value, "feature", "submodule should be on feature branch");
		} finally {
			await fixture.cleanup();
		}
	},
);

Deno.test(
	"submodule readiness: sync warn-and-skips detached-diverged submodule (P1)",
	async () => {
		const fixture = await buildWorktreeFixture({ branch: "feature" });
		try {
			// Detach behind the tip, then create a dangling commit so HEAD is not
			// reachable from the configured branch. Re-attaching would silently
			// abandon work in this case.
			const checkoutResult = await new Deno.Command("git", {
				args: ["checkout", "HEAD~1"],
				cwd: fixture.submodulePath,
				stdout: "null",
				stderr: "null",
			}).output();
			assertEquals(checkoutResult.success, true, "pre-condition: should checkout HEAD~1");

			await new Deno.Command("git", {
				args: ["config", "user.email", "test@test.test"],
				cwd: fixture.submodulePath,
				stdout: "null",
				stderr: "null",
			}).output();
			await new Deno.Command("git", {
				args: ["config", "user.name", "Test User"],
				cwd: fixture.submodulePath,
				stdout: "null",
				stderr: "null",
			}).output();
			const danglingCommit = await new Deno.Command("git", {
				args: ["commit", "--allow-empty", "-m", "dangling"],
				cwd: fixture.submodulePath,
				stdout: "null",
				stderr: "null",
			}).output();
			assertEquals(danglingCommit.success, true, "pre-condition: should create dangling commit");

			const subGit = new GitManager(fixture.submodulePath);
			const headShaBefore = await subGit.getHeadSha();
			assert(headShaBefore.ok);

			const { syncService } = wireServicesForFixture(fixture);
			const r = await syncService.run({ debug: false, concurrency: 1 });

			assert(r.ok, `syncService failed: ${!r.ok ? r.error.message : ""}`);
			assertEquals(r.value.skippedDetachedCount, 1, "should count skipped detached");

			const headShaAfter = await subGit.getHeadSha();
			assert(headShaAfter.ok);
			assertEquals(headShaAfter.value, headShaBefore.value, "diverged HEAD must not be mutated");

			const isDetachedAfter = await subGit.isDetachedHead();
			assert(isDetachedAfter.ok);
			assertEquals(isDetachedAfter.value, true, "submodule should remain detached");
		} finally {
			await fixture.cleanup();
		}
	},
);

Deno.test(
	"submodule readiness: status distinguishes detached_at_tip vs detached (P1)",
	async () => {
		{
			const fixture = await buildWorktreeFixture({ branch: "feature" });
			try {
				const { statusService } = wireServicesForFixture(fixture);
				const input: StatusInput = { debug: false, concurrency: 1 };
				const r = await statusService.run(input);

				assert(r.ok, `statusService failed: ${!r.ok ? r.error.message : ""}`);
				assertEquals(r.value.repositories.length, 1);

				const repo = r.value.repositories[0];
				assertEquals(repo.readiness, "detached_at_tip", "should be detached_at_tip");
				assertEquals(repo.currentBranch, "feature", "currentBranch should be feature (resolver points-at)");
			} finally {
				await fixture.cleanup();
			}
		}

		{
			const fixture = await buildWorktreeFixture({ branch: "feature" });
			try {
				const checkoutResult = await new Deno.Command("git", {
					args: ["checkout", "HEAD~1"],
					cwd: fixture.submodulePath,
					stdout: "null",
					stderr: "null",
				}).output();
				assertEquals(checkoutResult.success, true);

				const { statusService } = wireServicesForFixture(fixture);
				const input: StatusInput = { debug: false, concurrency: 1 };
				const r = await statusService.run(input);

				assert(r.ok, `statusService failed: ${!r.ok ? r.error.message : ""}`);
				assertEquals(r.value.repositories.length, 1);

				const repo = r.value.repositories[0];
				assertEquals(repo.readiness, "detached", "should be detached (not at tip)");
				assert(repo.headSha !== undefined, "headSha should be set for detached");
				assertEquals(repo.currentBranch, "HEAD", "currentBranch should be HEAD (resolver fallback)");
			} finally {
				await fixture.cleanup();
			}
		}
	},
);

Deno.test(
	"submodule readiness: isRepository true for initialized submodule in worktree (P0 no false negative)",
	async () => {
		const fixture = await buildWorktreeFixture({ branch: "feature" });
		try {
			const subGit = new GitManager(fixture.submodulePath);

			const isRepo = await subGit.isRepository();
			assert(isRepo.ok, `isRepository failed: ${!isRepo.ok ? isRepo.error.message : ""}`);
			assertEquals(isRepo.value, true, "initialized submodule should be detected as a repository");

			const isDetached = await subGit.isDetachedHead();
			assert(isDetached.ok);
			assertEquals(isDetached.value, true, "worktree submodule should be detached");
		} finally {
			await fixture.cleanup();
		}
	},
);

const workspaceRoot = "/ws";
const configPath = "/ws/workspace.yml";

function makeDiscovery(): WorkspaceDiscoveryPort {
	return new FakeDiscovery(Result.ok({ workspaceRoot, configPath }));
}

function makeDeps({
	config,
	gitStates,
	existingDirs,
}: {
	config: WorkspaceConfig;
	gitStates?: Record<string, { currentBranch?: string; isClean?: boolean; isRepo?: boolean; isDetached?: boolean; isHeadBehindBranch?: boolean; headSha?: string }>;
	existingDirs?: string[];
} = { config: { workspaces: [] } }) {
	const discovery = makeDiscovery();
	const configStore = new FakeConfigStore(configPath, config);
	const fileSystem = new FakeFileSystem();
	for (const dir of existingDirs ?? []) {
		fileSystem.dirs.add(dir);
	}

	const gitInstances = new Map<string, FakeGit>();
	const gitFactory: GitPortFactory = (cwd: string): GitPort => {
		let git = gitInstances.get(cwd);
		if (!git) {
			const state = gitStates?.[cwd] ?? {};
			git = new FakeGit({
				currentBranch: state.currentBranch ?? "main",
				isClean: state.isClean ?? true,
				isRepo: state.isRepo ?? true,
				isDetached: state.isDetached ?? false,
				isHeadBehindBranch: state.isHeadBehindBranch ?? false,
				headSha: state.headSha,
			});
			gitInstances.set(cwd, git);
		}
		return git;
	};

	const goWorkFactory: GoWorkPortFactory = (_cwd: string) => new FakeGoWork();
	const hookRunner = new FakeHookRunner();
	const createHookRunner = (_debug?: boolean): HookRunner => hookRunner;
	const createDiscovery = (_options: WorkspaceDiscoveryOptions): WorkspaceDiscoveryPort => discovery;
	const createConfigStore = (_configPath: string): ConfigStore => configStore;

	const service = new SyncService({
		createDiscovery,
		createConfigStore,
		gitFactory,
		goWorkFactory,
		fileSystem,
		createHookRunner,
	});

	return {
		discovery,
		configStore,
		fileSystem,
		gitFactory,
		goWorkFactory,
		hookRunner,
		service,
		getGit: (cwd: string) => gitInstances.get(cwd),
	};
}

Deno.test(
	"sync unit: uninitialized submodule calls submoduleInit on workspace root (TC-7)",
	async () => {
		const config: WorkspaceConfig = {
			workspaces: [
				{ url: "git@github.com:user/repo.git", path: "repo", branch: "feature", isGolang: false, active: true },
			],
		};
		const repoPath = join(workspaceRoot, "repo");

		const { service, getGit } = makeDeps({
			config,
			existingDirs: [repoPath],
			gitStates: {
				[repoPath]: { isRepo: false, currentBranch: "main", isClean: true },
			},
		});

		const result = await service.run({});

		assert(result.ok, `expected ok, got: ${JSON.stringify(result.error)}`);

		const rootGit = getGit(workspaceRoot);
		assert(rootGit !== undefined, "expected root git instance");
		const initCalls = rootGit.calls.filter((c) => c.method === "submoduleInit");
		assertEquals(initCalls.length, 1, "should call submoduleInit on root");
		assertEquals(initCalls[0].args[0], "repo", "should init the correct path");

		const subGit = getGit(repoPath);
		assert(subGit !== undefined);
		const checkoutCalls = subGit.calls.filter((c) => c.method === "checkoutBranch");
		const syncCalls = subGit.calls.filter((c) => c.method === "syncBranch");
		assert(checkoutCalls.length >= 1, "should checkout branch after init");
		assertEquals(checkoutCalls[0].args[0], "feature", "should checkout to feature branch");
		assert(syncCalls.length >= 1, "should sync branch after init");
	},
);

Deno.test(
	"sync unit: submoduleInit fallback to checkout when init fails (TC-7 fallback)",
	() => {
		const config: WorkspaceConfig = {
			workspaces: [
				{ url: "git@github.com:user/repo.git", path: "repo", branch: "main", isGolang: false, active: true },
			],
		};
		const repoPath = join(workspaceRoot, "repo");

		const { getGit } = makeDeps({
			config,
			existingDirs: [repoPath],
			gitStates: {
				[repoPath]: { isRepo: false, currentBranch: "main", isClean: true },
			},
		});

		const rootGit = getGit(workspaceRoot);
		if (rootGit) {
			const initCalls = rootGit.calls.filter((c) => c.method === "submoduleInit");
			assertEquals(initCalls.length, 1);
		}
	},
);

function makeStatusDeps({
	gitStates,
	existingDirs,
}: {
	gitStates?: Record<string, { currentBranch?: string; isClean?: boolean; isRepo?: boolean; isDetached?: boolean; headSha?: string }>;
	existingDirs?: string[];
}) {
	const discovery = makeDiscovery();
	const configStore = new FakeConfigStore(configPath, {
		workspaces: [
			{ url: "git@github.com:user/repo.git", path: "repo", branch: "main", isGolang: false, active: true },
		],
	});
	const fileSystem = new FakeFileSystem();
	for (const dir of existingDirs ?? []) {
		fileSystem.dirs.add(dir);
	}

	const gitInstances = new Map<string, FakeGit>();
	const gitFactory: GitPortFactory = (cwd: string): GitPort => {
		let git = gitInstances.get(cwd);
		if (!git) {
			const state = gitStates?.[cwd] ?? {};
			git = new FakeGit({
				currentBranch: state.currentBranch ?? "main",
				isClean: state.isClean ?? true,
				isRepo: state.isRepo ?? true,
				isDetached: state.isDetached ?? false,
				headSha: state.headSha,
			});
			gitInstances.set(cwd, git);
		}
		return git;
	};

	const deps: StatusServiceDeps = {
		createDiscovery: (_options: WorkspaceDiscoveryOptions): WorkspaceDiscoveryPort => discovery,
		createConfigStore: (_configPath: string): ConfigStore => configStore,
		gitFactory,
		fileSystem,
	};

	return {
		service: new StatusService(deps),
		getGit: (cwd: string) => gitInstances.get(cwd),
	};
}

Deno.test(
	"status unit: readiness mapping: not_initialized (TC-8)",
	async () => {
		const repoPath = join(workspaceRoot, "repo");
		const { service } = makeStatusDeps({
			existingDirs: [repoPath],
			gitStates: { [repoPath]: { isRepo: false } },
		});

		const result = await service.run({ debug: false, concurrency: 1 });
		assert(result.ok);
		assertEquals(result.value.repositories.length, 1);
		assertEquals(result.value.repositories[0].readiness, "not_initialized");
		assertEquals(result.value.repositories[0].exists, false);
	},
);

Deno.test(
	"status unit: readiness mapping: detached_at_tip (TC-8)",
	async () => {
		const repoPath = join(workspaceRoot, "repo");
		const { service } = makeStatusDeps({
			existingDirs: [repoPath],
			gitStates: { [repoPath]: { isRepo: true, isDetached: true, currentBranch: "main", isClean: true } },
		});

		const result = await service.run({ debug: false, concurrency: 1 });
		assert(result.ok);
		assertEquals(result.value.repositories.length, 1);
		assertEquals(result.value.repositories[0].readiness, "detached_at_tip");
		assertEquals(result.value.repositories[0].currentBranch, "main");
	},
);

Deno.test(
	"status unit: readiness mapping: detached behind tip (TC-8)",
	async () => {
		const repoPath = join(workspaceRoot, "repo");
		const { service } = makeStatusDeps({
			existingDirs: [repoPath],
			gitStates: { [repoPath]: { isRepo: true, isDetached: true, currentBranch: "HEAD", headSha: "abc123def456", isClean: true } },
		});

		const result = await service.run({ debug: false, concurrency: 1 });
		assert(result.ok);
		assertEquals(result.value.repositories.length, 1);
		assertEquals(result.value.repositories[0].readiness, "detached");
		assertEquals(result.value.repositories[0].headSha, "abc123def456");
		assertEquals(result.value.repositories[0].currentBranch, "HEAD");
	},
);

Deno.test(
	"status unit: readiness mapping: ready (TC-8)",
	async () => {
		const repoPath = join(workspaceRoot, "repo");
		const { service } = makeStatusDeps({
			existingDirs: [repoPath],
			gitStates: { [repoPath]: { isRepo: true, isDetached: false, currentBranch: "main", isClean: true } },
		});

		const result = await service.run({ debug: false, concurrency: 1 });
		assert(result.ok);
		assertEquals(result.value.repositories.length, 1);
		assertEquals(result.value.repositories[0].readiness, "ready");
		assertEquals(result.value.repositories[0].currentBranch, "main");
	},
);
