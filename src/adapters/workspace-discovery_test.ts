import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { AppErrorCode } from "../libs/app-error.ts";
import { DenoFileSystem } from "./file-system.ts";
import { WorkspaceDiscovery } from "./workspace-discovery.ts";

const fileSystem = new DenoFileSystem();

function writeFixture(dir: string, content?: string): string {
	const path = join(dir, "workspace.yml");
	Deno.writeTextFileSync(path, content ?? "workspaces: []");
	return path;
}

Deno.test("WorkspaceDiscovery: uses both config and workspaceRoot directly", async () => {
	const root = await Deno.makeTempDir();
	const configRel = "sub/workspace.yml";
	const configPath = join(root, configRel);
	Deno.mkdirSync(join(root, "sub"), { recursive: true });
	writeFixture(join(root, "sub"));

	const discovery = new WorkspaceDiscovery({
		config: configRel,
		workspaceRoot: root,
		startDir: root,
	}, fileSystem);

	const result = await discovery.discover();

	assert(result.ok, `expected ok, got: ${JSON.stringify(result.error)}`);
	assertEquals(result.value.workspaceRoot, root);
	assertEquals(result.value.configPath, configPath);
});

Deno.test("WorkspaceDiscovery: derives workspaceRoot from config directory when only config is set", async () => {
	const root = await Deno.makeTempDir();
	const configPath = writeFixture(root);

	const discovery = new WorkspaceDiscovery({
		config: configPath,
		startDir: root,
	}, fileSystem);

	const result = await discovery.discover();

	assert(result.ok, `expected ok, got: ${JSON.stringify(result.error)}`);
	assertEquals(result.value.configPath, configPath);
	assertEquals(result.value.workspaceRoot, join(configPath, ".."));
});

Deno.test("WorkspaceDiscovery: joins config path under workspaceRoot when only workspaceRoot is set", async () => {
	const root = await Deno.makeTempDir();
	writeFixture(root);

	const discovery = new WorkspaceDiscovery({
		workspaceRoot: root,
		startDir: root,
	}, fileSystem);

	const result = await discovery.discover();

	assert(result.ok, `expected ok, got: ${JSON.stringify(result.error)}`);
	assertEquals(result.value.workspaceRoot, root);
	assertEquals(result.value.configPath, join(root, "workspace.yml"));
});

Deno.test("WorkspaceDiscovery: walks parent directories when neither option is set", async () => {
	const root = await Deno.makeTempDir();
	writeFixture(root);
	const nested = join(root, "a", "b", "c");
	Deno.mkdirSync(nested, { recursive: true });

	const discovery = new WorkspaceDiscovery({ startDir: nested }, fileSystem);
	const result = await discovery.discover();

	assert(result.ok, `expected ok, got: ${JSON.stringify(result.error)}`);
	assertEquals(result.value.workspaceRoot, root);
	assertEquals(result.value.configPath, join(root, "workspace.yml"));
});

Deno.test("WorkspaceDiscovery: returns error Result when config is not found", async () => {
	const root = await Deno.makeTempDir();
	const nested = join(root, "a", "b", "c");
	Deno.mkdirSync(nested, { recursive: true });

	const discovery = new WorkspaceDiscovery({ startDir: nested }, fileSystem);

	const result = await discovery.discover();

	assert(!result.ok, "expected error result when config not found");
	assertEquals(result.error.code, AppErrorCode.CONFIG_NOT_FOUND);
});
