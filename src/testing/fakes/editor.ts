import { Result } from "typescript-result";
import { AppError, AppErrorCode } from "../../libs/app-error.ts";
import type { EditorPort } from "../../ports/editor.ts";

export class FakeEditor implements EditorPort {
	calls: { directory: string; editor: string }[] = [];
	failNext = false;

	openEditor(directory: string, editor: string): Promise<Result<void, AppError>> {
		this.calls.push({ directory, editor });
		if (this.failNext) {
			this.failNext = false;
			return Promise.resolve(Result.error(new AppError(AppErrorCode.INTERNAL, "fake editor failure")));
		}
		return Promise.resolve(Result.ok());
	}
}
