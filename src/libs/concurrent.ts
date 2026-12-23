import { Result } from "typescript-result";

/**
 * Processes items concurrently with a concurrency limit. On failure, stops
 * starting new items and returns the first error by input index.
 */
export async function processConcurrently<T, E extends Error>(
	items: T[],
	processor: (item: T) => Promise<Result<void, E>>,
	concurrency: number = 8,
): Promise<Result<void, E>> {
	if (items.length === 0) {
		return Result.ok();
	}

	const results: Result<void, E>[] = new Array(items.length);
	let nextIndex = 0;
	let failed = false;

	async function worker(): Promise<void> {
		while (nextIndex < items.length && !failed) {
			const index = nextIndex++;
			const result = await processor(items[index]);
			results[index] = result;
			if (!result.ok) {
				failed = true;
			}
		}
	}

	const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
	await Promise.all(workers);

	for (let i = 0; i < results.length; i++) {
		const result = results[i];
		if (result && !result.ok) {
			return result as Result<void, E>;
		}
	}

	return Result.ok();
}

/** Processes items concurrently, returning results in input order. Failures are collected, not short-circuited. */
export async function processConcurrentlyWithResults<T, R, E extends Error>(
	items: T[],
	processor: (item: T) => Promise<Result<R, E>>,
	concurrency: number = 8,
): Promise<Result<R, E>[]> {
	if (items.length === 0) {
		return [];
	}

	const results: Result<R, E>[] = new Array(items.length);
	let nextIndex = 0;

	async function worker(): Promise<void> {
		while (nextIndex < items.length) {
			const index = nextIndex++;
			results[index] = await processor(items[index]);
		}
	}

	const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
	await Promise.all(workers);

	return results;
}
