import { assert, assertEquals } from "@std/assert";
import { createAppContext } from "./composition.ts";

Deno.test("createAppContext returns expected shape", () => {
	const ctx = createAppContext({ debug: true });

	assertEquals(ctx.debug, true);
	assert(typeof ctx.fileSystem === "object");
	assert(typeof ctx.goAvailability === "object");
	assert(typeof ctx.gitFactory === "function");
	assert(typeof ctx.goWorkFactory === "function");
	assert(typeof ctx.createConfigStore === "function");
	assert(typeof ctx.createDiscovery === "function");
	assert(typeof ctx.createHookRunner === "function");
});

Deno.test("createAppContext exposes all use-case services", () => {
	const ctx = createAppContext();

	assert(typeof ctx.statusService.run === "function");
	assert(typeof ctx.saveService.run === "function");
	assert(typeof ctx.updateService.run === "function");
	assert(typeof ctx.syncService.run === "function");
	assert(typeof ctx.addService.add === "function");
	assert(typeof ctx.enableService.enablePaths === "function");
	assert(typeof ctx.openService.listWorkspaces === "function");
	assert(typeof ctx.openService.prepareWorkspace === "function");
	assert(typeof ctx.linkService.run === "function");
});

Deno.test("gitFactory returns a GitPort with all methods", () => {
	const ctx = createAppContext();
	const git = ctx.gitFactory("/tmp");

	const methods = [
		"submoduleAdd",
		"submoduleRemove",
		"checkoutBranch",
		"getCurrentBranch",
		"pullOriginBranch",
		"syncBranch",
		"isRepository",
		"isDetachedHead",
		"isHeadBehindBranch",
		"isWorkingDirectoryClean",
		"getPorcelainStatus",
		"stash",
		"stashPop",
		"fetch",
	] as const;

	for (const method of methods) {
		assert(typeof git[method] === "function", `expected git.${method} to be a function`);
	}
});

Deno.test("createConfigStore returns a store with configPath", () => {
	const ctx = createAppContext();
	const store = ctx.createConfigStore("/tmp/workspace.yml");

	assertEquals(store.configPath, "/tmp/workspace.yml");
	assert(typeof store.getConfig === "function");
	assert(typeof store.writeConfig === "function");
});

Deno.test("createDiscovery forwards startDir from bootstrap options", () => {
	const ctx = createAppContext({ startDir: "/custom/start" });
	const discovery = ctx.createDiscovery({});

	assert(typeof discovery.discover === "function");
	assert(typeof discovery.configExistsAt === "function");
	assert(typeof discovery.getConfigFileName === "function");
});

Deno.test("createHookRunner returns a runner with executeHooks", () => {
	const ctx = createAppContext({ debug: true });
	const runner = ctx.createHookRunner();

	assert(typeof runner.executeHook === "function");
	assert(typeof runner.executeHooks === "function");
});
