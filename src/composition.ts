import { ConfigManager } from "./adapters/config-store.ts";
import { DenoEditor } from "./adapters/editor.ts";
import { DenoFileSystem } from "./adapters/file-system.ts";
import { GitManager } from "./adapters/git.ts";
import { GoWork } from "./adapters/go-work.ts";
import { HookExecutor } from "./adapters/hooks.ts";
import { WorkspaceDiscovery } from "./adapters/workspace-discovery.ts";
import { CliffyConfirmer } from "./adapters/confirmer.ts";
import type { ConfigStore } from "./ports/config-store.ts";
import type { EditorPort } from "./ports/editor.ts";
import type { FileSystemPort } from "./ports/file-system.ts";
import type { GitPortFactory } from "./ports/git.ts";
import type { GoAvailabilityPort, GoWorkPortFactory } from "./ports/go-work.ts";
import type { HookRunner } from "./ports/hook-runner.ts";
import type { WorkspaceDiscoveryOptions, WorkspaceDiscoveryPort } from "./ports/workspace-discovery.ts";
import { AddService } from "./services/add.ts";
import { EnableService } from "./services/enable.ts";
import { LinkService } from "./services/link.ts";
import { UnlinkService } from "./services/unlink.ts";
import { OpenService } from "./services/open.ts";
import { SaveService } from "./services/save.ts";
import { StatusService } from "./services/status.ts";
import { SyncService } from "./services/sync.ts";
import { UpdateService } from "./services/update.ts";

export type BootstrapOptions = {
	debug?: boolean;
	/** Optional override for tests */
	startDir?: string;
};

export type AppContext = {
	debug: boolean;
	fileSystem: FileSystemPort;
	goAvailability: GoAvailabilityPort;
	gitFactory: GitPortFactory;
	goWorkFactory: GoWorkPortFactory;
	createConfigStore: (configPath: string) => ConfigStore;
	createDiscovery: (options: WorkspaceDiscoveryOptions) => WorkspaceDiscoveryPort;
	createHookRunner: (debug?: boolean) => HookRunner;
	statusService: StatusService;
	saveService: SaveService;
	updateService: UpdateService;
	syncService: SyncService;
	addService: AddService;
	enableService: EnableService;
	openService: OpenService;
	linkService: LinkService;
	unlinkService: UnlinkService;
};

export function createAppContext(options?: BootstrapOptions): AppContext {
	const debug = options?.debug ?? false;
	const startDir = options?.startDir;

	const fileSystem = new DenoFileSystem();
	const goAvailability = new GoWork();
	const editor: EditorPort = new DenoEditor();

	const createConfigStore = (configPath: string) => new ConfigManager(configPath);
	const createDiscovery = (opts: WorkspaceDiscoveryOptions) => new WorkspaceDiscovery({ ...opts, startDir: opts.startDir ?? startDir }, fileSystem);
	const createHookRunner = (hookDebug?: boolean) => new HookExecutor(hookDebug ?? debug);
	const gitFactory: GitPortFactory = (cwd: string) => new GitManager(cwd, debug);
	const goWorkFactory: GoWorkPortFactory = (cwd: string) => new GoWork(cwd);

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

	const updateService = new UpdateService({
		createDiscovery,
		createConfigStore,
		gitFactory,
		fileSystem,
	});

	const syncService = new SyncService({
		createDiscovery,
		createConfigStore,
		gitFactory,
		goWorkFactory,
		fileSystem,
		createHookRunner,
	});

	const addService = new AddService({
		createDiscovery,
		createConfigStore,
	});

	const enableService = new EnableService({
		createDiscovery,
		createConfigStore,
	});

	const openService = new OpenService({
		createDiscovery,
		createConfigStore,
		gitFactory,
		goWorkFactory,
		fileSystem,
		editor,
		createHookRunner,
	});

	const linkService = new LinkService({
		createDiscovery,
		createConfigStore,
		fileSystem,
		confirmer: new CliffyConfirmer(),
	});

	const unlinkService = new UnlinkService({
		createDiscovery,
		createConfigStore,
		fileSystem,
		confirmer: new CliffyConfirmer(),
	});

	return {
		debug,
		fileSystem,
		goAvailability,
		gitFactory,
		goWorkFactory,
		createConfigStore,
		createDiscovery,
		createHookRunner,
		statusService,
		saveService,
		updateService,
		syncService,
		addService,
		enableService,
		openService,
		linkService,
		unlinkService,
	};
}
