import { Result } from "typescript-result";
import { AppError, AppErrorCode } from "../../libs/app-error.ts";
import type { GoAvailabilityPort, GoWorkPort } from "../../ports/go-work.ts";

export class FakeGoWork implements GoWorkPort, GoAvailabilityPort {
	calls: { method: string; args: unknown[] }[] = [];
	available = true;
	private readonly failures = new Map<string, AppError>();

	failNextFor(method: string, error?: AppError): void {
		this.failures.set(method, error ?? new AppError(AppErrorCode.GO_WORK_FAILED, `fake ${method} failure`));
	}

	private record(method: string, args: unknown[]): void {
		this.calls.push({ method, args });
	}

	private takeFailure(method: string): AppError | undefined {
		const error = this.failures.get(method);
		if (error) {
			this.failures.delete(method);
		}
		return error;
	}

	init(): Promise<Result<void, AppError>> {
		this.record("init", []);
		const failure = this.takeFailure("init");
		if (failure) {
			return Promise.resolve(Result.error(failure));
		}
		return Promise.resolve(Result.ok());
	}

	use(paths: string[]): Promise<Result<void, AppError>> {
		this.record("use", [paths]);
		const failure = this.takeFailure("use");
		if (failure) {
			return Promise.resolve(Result.error(failure));
		}
		return Promise.resolve(Result.ok());
	}

	remove(paths: string[]): Promise<Result<void, AppError>> {
		this.record("remove", [paths]);
		const failure = this.takeFailure("remove");
		if (failure) {
			return Promise.resolve(Result.error(failure));
		}
		return Promise.resolve(Result.ok());
	}

	isAvailable(): Promise<Result<boolean, AppError>> {
		this.record("isAvailable", []);
		const failure = this.takeFailure("isAvailable");
		if (failure) {
			return Promise.resolve(Result.error(failure));
		}
		return Promise.resolve(Result.ok(this.available));
	}
}
