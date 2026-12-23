import { Result } from "typescript-result";
import { AppError, AppErrorCode } from "../../libs/app-error.ts";
import type { Confirmer } from "../../ports/confirmer.ts";

export class FakeConfirmer implements Confirmer {
	answers: boolean[];
	messages: string[] = [];

	constructor(answers: boolean[]) {
		this.answers = [...answers];
	}

	confirm(message: string): Promise<Result<boolean, AppError>> {
		this.messages.push(message);
		const answer = this.answers.shift();
		if (answer === undefined) {
			return Promise.resolve(Result.error(new AppError(AppErrorCode.CANCELLED, "no more canned answers")));
		}
		return Promise.resolve(Result.ok(answer));
	}
}
