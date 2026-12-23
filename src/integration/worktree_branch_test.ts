import { assert, assertEquals } from "@std/assert";
import { buildNormalFixture, buildWorktreeFixture, type WorktreeFixture, writeWorkspaceYamlWithBranch } from "./git_fixture.ts";
import { GitManager } from "../adapters/git.ts";
import { DenoFileSystem } from "../adapters/file-system.ts";
import { ConfigManager } from "../adapters/config-store.ts";
import { WorkspaceDiscovery } from "../adapters/workspace-discovery.ts";
import { type StatusInput, StatusService } from "../services/status.ts";
import { type SaveInput, SaveService } from "../services/save.ts";
import { type SyncInput, SyncService } from "../services/sync.ts";
import { FakeGoWork, FakeHookRunner } from "../testing/fakes.ts";
import type { GitPortFactory } from "../ports/git.ts";
import type { WorkspaceDiscoveryOptions, WorkspaceDiscoveryPort } from "../ports/workspace-discovery.ts";
import type { ConfigStore } from "../ports/config-store.ts";
import { parse } from "@std/yaml";
import type { WorkspaceConfig } from "../domain/config-schema.ts";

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

	const saveService = new SaveService({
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

	return { gitFactory, statusService, saveService, syncService, fileSystem };
}

async function runTopologyAssertions(
	buildFixture: () => Promise<WorktreeFixture>,
) {
	{
		const fixture = await buildFixture();
		try {
			const git = new GitManager(fixture.submodulePath);
			const r = await git.getCurrentBranch();

			assert(r.ok, `getCurrentBranch failed: ${!r.ok ? r.error.message : ""}`);
			assertEquals(r.value, fixture.branch);
		} finally {
			await fixture.cleanup();
		}
	}

	{
		const fixture = await buildFixture();
		try {
			const { statusService } = wireServicesForFixture(fixture);
			const input: StatusInput = { debug: false, concurrency: 1 };
			const r = await statusService.run(input);

			assert(r.ok, `statusService failed: ${!r.ok ? r.error.message : ""}`);
			assertEquals(r.value.repositories.length, 1);
			assertEquals(r.value.repositories[0].currentBranch, fixture.branch);
		} finally {
			await fixture.cleanup();
		}
	}

	{
		const fixture = await buildFixture();
		try {
			await writeWorkspaceYamlWithBranch(fixture, "main");

			const { saveService } = wireServicesForFixture(fixture);
			const input: SaveInput = { debug: false };
			const r = await saveService.run(input);

			assert(r.ok, `saveService failed: ${!r.ok ? r.error.message : ""}`);
			assertEquals(r.value.updatedCount, 1);
			assertEquals(r.value.changes.length, 1);
			assertEquals(r.value.changes[0].oldBranch, "main");
			assertEquals(r.value.changes[0].newBranch, fixture.branch);

			const yamlRaw = await Deno.readTextFile(fixture.configPath);
			const config = parse(yamlRaw) as WorkspaceConfig;
			assertEquals(config.workspaces[0].branch, fixture.branch);
		} finally {
			await fixture.cleanup();
		}
	}

	{
		const fixture = await buildFixture();
		try {
			const { syncService, gitFactory } = wireServicesForFixture(fixture);

			const syncInput: SyncInput = {
				debug: false,
				concurrency: 1,
			};
			const r = await syncService.run(syncInput);

			assert(r.ok, `syncService failed: ${!r.ok ? r.error.message : ""}`);
			assertEquals(r.value.syncedCount, 1);

			const git = gitFactory(fixture.submodulePath);
			const branchResult = await git.getCurrentBranch();
			assert(branchResult.ok);
			assertEquals(branchResult.value, fixture.branch);

			const symbolicRefOutput = await new Deno.Command("git", {
				args: ["symbolic-ref", "--short", "HEAD"],
				cwd: fixture.submodulePath,
				stdout: "null",
				stderr: "null",
			}).output();

			const gitNormalCheckout = new Deno.Command("git", {
				args: ["rev-parse", "--abbrev-ref", "HEAD"],
				cwd: fixture.submodulePath,
				stdout: "piped",
				stderr: "null",
			});
			const rawRevParse = await gitNormalCheckout.output();
			const revParseValue = new TextDecoder().decode(rawRevParse.stdout).trim();

			if (revParseValue === "HEAD") {
				assertEquals(
					symbolicRefOutput.success,
					false,
					"expected symbolic-ref to fail in worktree topology (HEAD should remain detached)",
				);
			}
		} finally {
			await fixture.cleanup();
		}
	}
}

Deno.test(
	"worktree branch resolution: normal checkout",
	async () => {
		await runTopologyAssertions(() => buildNormalFixture({ branch: "feature" }));
	},
);

Deno.test(
	"worktree branch resolution: worktree topology",
	async () => {
		await runTopologyAssertions(() => buildWorktreeFixture({ branch: "feature" }));
	},
);
