import { Result } from "typescript-result";
import { AppError, AppErrorCode } from "../libs/app-error.ts";
import type { EditorPort } from "../ports/editor.ts";

export class DenoEditor implements EditorPort {
	async openEditor(directory: string, editor: string): Promise<Result<void, AppError>> {
		return await Result.fromAsyncCatching(async () => {
			const parts = editor.split(" ").filter((p) => p.length > 0);
			const [editorCmd, ...args] = parts;

			const command = new Deno.Command(editorCmd, {
				args,
				cwd: directory,
				stdin: "inherit",
				stdout: "inherit",
				stderr: "inherit",
			});

			const child = command.spawn();
			const status = await child.status;
			if (!status.success) {
				throw new Error(`Editor exited with code ${status.code}`);
			}
		}).mapError(
			(error) => new AppError(AppErrorCode.INTERNAL, `Failed to open editor for ${directory}`, { cause: error as Error }),
		);
	}
}
