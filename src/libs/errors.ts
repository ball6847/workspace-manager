import { Result } from "typescript-result";
import { AppError, AppErrorCode, type AppErrorOptions } from "./app-error.ts";

/** Legacy alias producing an AppError with INTERNAL code. */
export class ErrorWithCause extends AppError {
	constructor(message: string, cause: Error) {
		super(AppErrorCode.INTERNAL, message, { cause });
	}
}

export function wrapError(context: string, cause: Error, code: AppErrorCode = AppErrorCode.INTERNAL): AppError {
	return new AppError(code, context, { cause });
}

export function wrapErrorResult<T = void>(context: string, cause: Error, code: AppErrorCode = AppErrorCode.INTERNAL): Result<T, AppError> {
	return Result.error(new AppError(code, context, { cause }));
}

export { AppError, AppErrorCode, type AppErrorOptions };
