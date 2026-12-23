import { assert, assertEquals } from "@std/assert";
import { AppErrorCode } from "../libs/app-error.ts";
import { GitManager } from "../adapters/git.ts";
import { ConfigManager } from "../adapters/config-store.ts";
import { FakeConfigStore, FakeEditor, FakeGit, FakeGoWork } from "./fakes.ts";
import type { GitPort } from "../ports/git.ts";
import type { ConfigStore } from "../ports/config-store.ts";

Deno.test("FakeGit returns configured branch and records calls", async () => {
	const git = new FakeGit({ currentBranch: "feature-x" });
	const branch = await git.getCurrentBranch();

	assert(branch.ok);
	assertEquals(branch.value, "feature-x");
	assertEquals(git.calls.length, 1);
	assertEquals(git.calls[0].method, "getCurrentBranch");
});

Deno.test("FakeGit can simulate failure via state", async () => {
	const git = new FakeGit({ failNextMethods: ["getCurrentBranch"] });
	const branch = await git.getCurrentBranch();

	assert(!branch.ok);
	assertEquals(branch.error.code, AppErrorCode.GIT_FAILED);
});

Deno.test("FakeGit failNextFor fails only the named method, once", async () => {
	const git = new FakeGit({ currentBranch: "main" });
	git.failNextFor("syncBranch");

	const branch = await git.getCurrentBranch();
	assert(branch.ok);
	assertEquals(branch.value, "main");

	const first = await git.syncBranch("main");
	assert(!first.ok);
	assertEquals(first.error.code, AppErrorCode.GIT_FAILED);

	const second = await git.syncBranch("main");
	assert(second.ok);
});

Deno.test("FakeGoWork failNextFor fails only the named method", async () => {
	const goWork = new FakeGoWork();
	goWork.failNextFor("use");

	const init = await goWork.init();
	assert(init.ok);

	const use = await goWork.use(["a"]);
	assert(!use.ok);
	assertEquals(use.error.code, AppErrorCode.GO_WORK_FAILED);

	const remove = await goWork.remove(["a"]);
	assert(remove.ok);
});

Deno.test("FakeEditor records calls", async () => {
	const editor = new FakeEditor();
	const result = await editor.openEditor("/ws/repo", "nvim");

	assert(result.ok);
	assertEquals(editor.calls, [{ directory: "/ws/repo", editor: "nvim" }]);
});

Deno.test("FakeEditor failNext fails once then recovers", async () => {
	const editor = new FakeEditor();
	editor.failNext = true;

	const first = await editor.openEditor("/ws/repo", "nvim");
	assert(!first.ok);
	assertEquals(first.error.code, AppErrorCode.INTERNAL);

	const second = await editor.openEditor("/ws/repo", "nvim");
	assert(second.ok);
	assertEquals(editor.calls.length, 2);
});

Deno.test("FakeConfigStore round-trips config", async () => {
	const config = {
		workspaces: [
			{ url: "git@example.com:a.git", path: "a", branch: "main", isGolang: false, active: true },
		],
	};
	const store: ConfigStore = new FakeConfigStore("/tmp/workspace.yml", config);

	const read = await store.getConfig();
	assert(read.ok);
	assertEquals(read.value.workspaces.length, 1);

	const active = store.getActiveWorkspaces(read.value);
	assertEquals(active.length, 1);
	assertEquals(active[0].path, "a");
});

Deno.test("FakeConfigStore enableWorkspace mutates config", () => {
	const config = {
		workspaces: [
			{ url: "git@example.com:a.git", path: "a", branch: "main", isGolang: false, active: false },
		],
	};
	const store = new FakeConfigStore("/tmp/workspace.yml", config);
	const result = store.enableWorkspace("a", config);

	assert(result.ok);
	assertEquals(config.workspaces[0].active, true);
});

Deno.test("Adapters type-check as ports at compile time", () => {
	const _git: GitPort = new GitManager(".");
	const _store: ConfigStore = new ConfigManager("./workspace.yml");
});
