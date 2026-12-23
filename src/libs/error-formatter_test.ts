import { assert, assertEquals } from "@std/assert";
import { AppError, AppErrorCode } from "./app-error.ts";
import { presentCommandError } from "./error-formatter.ts";

class ConsoleCapture {
	logs: string[] = [];

	attach(): () => void {
		const originalLog = console.log;
		console.log = (...args: unknown[]) => {
			this.logs.push(args.join(" "));
		};
		return () => {
			console.log = originalLog;
		};
	}
}

Deno.test("presentCommandError prints code for AppError", () => {
	const capture = new ConsoleCapture();
	const restore = capture.attach();
	try {
		presentCommandError("Sync", new AppError(AppErrorCode.GIT_FAILED, "clone failed"));
		assertEquals(capture.logs.length, 1);
		assert(capture.logs[0].includes("[GIT_FAILED]"));
		assert(capture.logs[0].includes("clone failed"));
	} finally {
		restore();
	}
});

Deno.test("presentCommandError prints context and cause chain in debug mode", () => {
	const capture = new ConsoleCapture();
	const restore = capture.attach();
	try {
		const cause = new Error("network timeout");
		const error = new AppError(AppErrorCode.HOOK_FAILED, "hook crashed", { cause, context: { cmd: "lint" } });
		presentCommandError("Sync", error, { debug: true });
		assertEquals(capture.logs.length, 3);
		assert(capture.logs[0].includes("hook crashed"));
		assert(capture.logs[1].includes('"cmd": "lint"'));
		assert(capture.logs[2].includes("network timeout"));
	} finally {
		restore();
	}
});

Deno.test("presentCommandError skips debug output when debug is false", () => {
	const capture = new ConsoleCapture();
	const restore = capture.attach();
	try {
		const error = new AppError(AppErrorCode.HOOK_FAILED, "hook crashed", { context: { cmd: "lint" } });
		presentCommandError("Sync", error, { debug: false });
		assertEquals(capture.logs.length, 1);
	} finally {
		restore();
	}
});

Deno.test("presentCommandError prints JSON when json option is true", () => {
	const capture = new ConsoleCapture();
	const restore = capture.attach();
	try {
		const error = new AppError(AppErrorCode.GIT_FAILED, "clone failed");
		presentCommandError("Status", error, { json: true });
		assertEquals(capture.logs.length, 1);
		const parsed = JSON.parse(capture.logs[0]);
		assertEquals(parsed.error.code, "GIT_FAILED");
		assertEquals(parsed.error.message, "clone failed");
	} finally {
		restore();
	}
});
