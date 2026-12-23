import { assert, assertEquals, assertFalse } from "@std/assert";
import { Result } from "typescript-result";
import { AppError, AppErrorCode, isAppError } from "../libs/app-error.ts";
import type { ConfigStore } from "../ports/config-store.ts";
import type { GitPort, GitPortFactory } from "../ports/git.ts";
import type { GoWorkPortFactory } from "../ports/go-work.ts";
import type { HookRunner } from "../ports/hook-runner.ts";
import type { WorkspaceDiscoveryOptions, WorkspaceDiscoveryPort } from "../ports/workspace-discovery.ts";
import { FakeConfigStore, FakeDiscovery, FakeEditor, FakeFileSystem, type FakeFsEntry, FakeGit, FakeGoWork, FakeHookRunner } from "../testing/fakes.ts";
import type { WorkspaceConfig } from "../types/config.ts";
import { OpenService, type OpenServiceDeps } from "./open.ts";

const workspaceRoot = "/ws";
const configPath = "/ws/workspace.yml";

function makeDeps(
	config: WorkspaceConfig,
	options: { fs?: FakeFileSystem; editor?: FakeEditor; hookRunner?: FakeHookRunner; discovery?: WorkspaceDiscoveryPort } = {},
) {
	const discovery = options.discovery ?? new FakeDiscovery(Result.ok({ workspaceRoot, configPath }));
	const configStore = new FakeConfigStore(configPath, config);
	const fileSystem = options.fs ?? new FakeFileSystem();
	const editor = options.editor ?? new FakeEditor();
	const hookRunner = options.hookRunner ?? new FakeHookRunner();

	const gitInstances = new Map<string, FakeGit>();
	const gitFactory: GitPortFactory = (cwd: string): GitPort => {
		let git = gitInstances.get(cwd);
		if (!git) {
			git = new FakeGit({ currentBranch: "main" });
			gitInstances.set(cwd, git);
		}
		return git;
	};
	const goWorkFactory: GoWorkPortFactory = (_cwd: string) => new FakeGoWork();

	const deps: OpenServiceDeps = {
		createDiscovery: (_options: WorkspaceDiscoveryOptions): WorkspaceDiscoveryPort => discovery,
		createConfigStore: (_configPath: string): ConfigStore => configStore,
		gitFactory,
		goWorkFactory,
		fileSystem,
		editor,
		createHookRunner: (_debug?: boolean): HookRunner => hookRunner,
	};

	return {
		service: new OpenService(deps),
		configStore,
		fileSystem,
		editor,
		hookRunner,
		getGit: (cwd: string) => gitInstances.get(cwd),
	};
}

Deno.test("TC-O001: listWorkspaces happy path — returns workspace info", async () => {
	const fs = new FakeFileSystem(
		new Map<string, FakeFsEntry>([
			["/ws", { kind: "dir" }],
			["/ws/projects/repo1", { kind: "dir" }],
		]),
	);
	const config: WorkspaceConfig = {
		workspaces: [
			{ url: "git@example.com:a/r1.git", path: "projects/repo1", branch: "main", isGolang: false, active: true },
			{ url: "git@example.com:a/r2.git", path: "projects/repo2", branch: "develop", isGolang: true, active: false },
		],
	};
	const { service } = makeDeps(config, { fs });

	const result = await service.listWorkspaces({ editor: "nvim" });

	assert(result.ok);
	if (result.ok) {
		assertEquals(result.value.workspaceRoot, workspaceRoot);
		assertEquals(result.value.configPath, configPath);
		assertEquals(result.value.editor, "nvim");
		assertEquals(result.value.workspaces.length, 2);

		const [first, second] = result.value.workspaces;
		assertEquals(first.path, "projects/repo1");
		assertEquals(first.url, "git@example.com:a/r1.git");
		assertEquals(first.branch, "main");
		assertEquals(first.isActive, true);
		assertEquals(first.isGolang, false);
		assertEquals(first.directory, "/ws/projects/repo1");
		assertEquals(first.exists, true);
		assertEquals(first.displayName, "◉ projects/repo1 (main)");

		assertEquals(second.path, "projects/repo2");
		assertEquals(second.isActive, false);
		assertEquals(second.isGolang, true);
		assertEquals(second.directory, "/ws/projects/repo2");
		assertEquals(second.exists, false);
		assertEquals(second.displayName, "○ projects/repo2 (develop) (disabled, not found)");
	}
});

Deno.test("TC-O002: listWorkspaces discovery error propagates", async () => {
	const discovery = new FakeDiscovery(Result.error(new AppError(AppErrorCode.CONFIG_NOT_FOUND, "not found")));
	const { service } = makeDeps({ workspaces: [] }, { discovery });

	const result = await service.listWorkspaces({ editor: "nvim" });

	assertFalse(result.ok);
	if (!result.ok) {
		assert(isAppError(result.error));
		assertEquals(result.error.code, AppErrorCode.CONFIG_NOT_FOUND);
	}
});

Deno.test("TC-O003: prepareWorkspace — workspace not found → CONFIG_INVALID", async () => {
	const config: WorkspaceConfig = {
		workspaces: [
			{ url: "git@example.com:a/r1.git", path: "projects/repo1", branch: "main", isGolang: false, active: true },
		],
	};
	const { service } = makeDeps(config);

	const result = await service.prepareWorkspace({ path: "projects/nope", enableIfDisabled: false });

	assertFalse(result.ok);
	if (!result.ok) {
		assert(isAppError(result.error));
		assertEquals(result.error.code, AppErrorCode.CONFIG_INVALID);
	}
});

Deno.test("TC-O004: prepareWorkspace — disabled workspace without enableIfDisabled → CANCELLED", async () => {
	const config: WorkspaceConfig = {
		workspaces: [
			{ url: "git@example.com:a/r1.git", path: "projects/repo1", branch: "main", isGolang: false, active: false },
		],
	};
	const { service, configStore, getGit } = makeDeps(config);

	const result = await service.prepareWorkspace({ path: "projects/repo1", enableIfDisabled: false });

	assertFalse(result.ok);
	if (!result.ok) {
		assert(isAppError(result.error));
		assertEquals(result.error.code, AppErrorCode.CANCELLED);
	}
	assertEquals(configStore.writes.length, 0);
	assertEquals(getGit(workspaceRoot), undefined);
});

Deno.test("TC-O005: prepareWorkspace — active workspace → no writes, no checkout", async () => {
	const config: WorkspaceConfig = {
		workspaces: [
			{ url: "git@example.com:a/r1.git", path: "projects/repo1", branch: "main", isGolang: false, active: true },
		],
	};
	const { service, configStore, getGit } = makeDeps(config);

	const result = await service.prepareWorkspace({ path: "projects/repo1", enableIfDisabled: false });

	assert(result.ok);
	if (result.ok) {
		assertEquals(result.value.newlyEnabled, false);
		assertEquals(result.value.path, "projects/repo1");
		assertEquals(result.value.directory, "/ws/projects/repo1");
		assertEquals(result.value.globalHookResults.length, 0);
		assertEquals(result.value.workspaceHookResults.length, 0);
	}
	assertEquals(configStore.writes.length, 0);
	assertEquals(getGit(workspaceRoot), undefined);
});

Deno.test("TC-O006: prepareWorkspace — disabled workspace with enableIfDisabled → enable, checkout, hooks", async () => {
	const config: WorkspaceConfig = {
		hooks: { postSyncHooks: [{ cmd: ["echo", "global"] }] },
		workspaces: [
			{
				url: "git@example.com:a/r1.git",
				path: "projects/repo1",
				branch: "main",
				isGolang: false,
				active: false,
				postSyncHooks: [{ cmd: ["echo", "workspace"] }],
			},
		],
	};
	const { service, configStore, hookRunner, getGit } = makeDeps(config);

	const result = await service.prepareWorkspace({ path: "projects/repo1", enableIfDisabled: true });

	assert(result.ok);
	if (result.ok) {
		assertEquals(result.value.newlyEnabled, true);
		assertEquals(result.value.globalHookResults.length, 1);
		assertEquals(result.value.workspaceHookResults.length, 1);
	}

	assertEquals(configStore.writes.length, 1);
	assertEquals(configStore.writes[0].workspaces[0].active, true);

	const rootGit = getGit(workspaceRoot);
	assert(rootGit);
	const addCalls = rootGit.calls.filter((c) => c.method === "submoduleAdd");
	assertEquals(addCalls.length, 1);
	assertEquals(addCalls[0].args, ["git@example.com:a/r1.git", "projects/repo1", "main"]);

	const childGit = getGit("/ws/projects/repo1");
	assert(childGit);
	assertEquals(childGit.calls.filter((c) => c.method === "checkoutBranch").length, 1);
	assertEquals(childGit.calls.filter((c) => c.method === "pullOriginBranch").length, 1);

	assertEquals(hookRunner.hooks.length, 2);
	assertEquals(hookRunner.hooks[0].hook.cmd, ["echo", "global"]);
	assertEquals(hookRunner.hooks[1].hook.cmd, ["echo", "workspace"]);
	assertEquals(hookRunner.hooks[0].context.root, workspaceRoot);
	assertEquals(hookRunner.hooks[0].context.path, "projects/repo1");
});

Deno.test("TC-O007: openInEditor calls EditorPort.openEditor with correct args", async () => {
	const editor = new FakeEditor();
	const { service } = makeDeps({ workspaces: [] }, { editor });

	const result = await service.openInEditor("/ws/projects/repo1", "nvim");

	assert(result.ok);
	assertEquals(editor.calls.length, 1);
	assertEquals(editor.calls[0], { directory: "/ws/projects/repo1", editor: "nvim" });
});

Deno.test("TC-O008: openInEditor error propagation", async () => {
	const editor = new FakeEditor();
	editor.failNext = true;
	const { service } = makeDeps({ workspaces: [] }, { editor });

	const result = await service.openInEditor("/ws/projects/repo1", "nvim");

	assertFalse(result.ok);
	if (!result.ok) {
		assert(isAppError(result.error));
		assertEquals(result.error.code, AppErrorCode.INTERNAL);
	}
});
