import type { Result } from "typescript-result";
import type { AppError } from "../libs/app-error.ts";

export type EditorPort = {
	openEditor(directory: string, editor: string): Promise<Result<void, AppError>>;
};
