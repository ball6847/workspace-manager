import { Result } from "typescript-result";
import { AppError, AppErrorCode } from "../../libs/app-error.ts";
import type { FileSystemPort } from "../../ports/file-system.ts";

export type FakeFsEntry =
	| { kind: "dir" }
	| { kind: "file" }
	| { kind: "symlink"; target: string };

export class FakeFileSystem implements FileSystemPort {
	dirs = new Set<string>();
	entries = new Map<string, FakeFsEntry>();
	calls: { method: string; args: unknown[] }[] = [];

	constructor(entries: Map<string, FakeFsEntry> = new Map()) {
		this.entries = entries;
		for (const [path, entry] of entries) {
			if (entry.kind === "dir") {
				this.dirs.add(path);
			}
		}
	}

	private record(method: string, args: unknown[]): void {
		this.calls.push({ method, args });
	}

	isDir(path: string): Promise<Result<void, AppError>> {
		const entry = this.entries.get(path);
		if (this.dirs.has(path) || entry?.kind === "dir") {
			return Promise.resolve(Result.ok());
		}
		return Promise.resolve(Result.error(new AppError(AppErrorCode.PATH_INVALID, `directory does not exist: ${path}`)));
	}

	isDirectoryEmpty(_path: string): Promise<Result<boolean, AppError>> {
		return Promise.resolve(Result.ok(true));
	}

	lstat(path: string): Promise<Result<{ isDirectory: boolean; isSymlink: boolean }, AppError>> {
		const entry = this.entries.get(path);
		if (entry) {
			return Promise.resolve(Result.ok({ isDirectory: entry.kind === "dir", isSymlink: entry.kind === "symlink" }));
		}
		if (this.dirs.has(path)) {
			return Promise.resolve(Result.ok({ isDirectory: true, isSymlink: false }));
		}
		return Promise.resolve(Result.error(new AppError(AppErrorCode.FS_FAILED, `lstat failed: ${path}`)));
	}

	readLink(path: string): Promise<Result<string, AppError>> {
		const entry = this.entries.get(path);
		if (entry?.kind !== "symlink") {
			return Promise.resolve(Result.error(new AppError(AppErrorCode.FS_FAILED, `not a symlink: ${path}`)));
		}
		return Promise.resolve(Result.ok(entry.target));
	}

	createSymlink(target: string, linkPath: string): Promise<Result<void, AppError>> {
		this.record("createSymlink", [target, linkPath]);
		this.entries.set(linkPath, { kind: "symlink", target });
		return Promise.resolve(Result.ok());
	}

	remove(path: string): Promise<Result<void, AppError>> {
		this.record("remove", [path]);
		if (this.entries.has(path)) {
			this.entries.delete(path);
			this.dirs.delete(path);
			return Promise.resolve(Result.ok());
		}
		return Promise.resolve(Result.error(new AppError(AppErrorCode.FS_FAILED, `remove failed: ${path}`)));
	}

	ensureDir(path: string): Promise<Result<void, AppError>> {
		this.record("ensureDir", [path]);
		this.entries.set(path, { kind: "dir" });
		this.dirs.add(path);
		return Promise.resolve(Result.ok());
	}
}
