import { unzipSync } from 'fflate';
import allProviders, { type Provider } from '../stores/providers.svelte.ts';
import userState from '../stores/user.svelte.ts';
import { BBC_API_URL } from '../config/constants.ts';

export class BBC_API_Error extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'BBC_API_Error';
	}
}

/**
 * Turns a non-OK response into a BBC_API_Error with an accurate message.
 * Only HTTP 404 is reported as "not found"; any other status surfaces the
 * server's error message (or a status-aware fallback) so callers don't
 * mislabel e.g. a 500 or 403 as "not found".
 */
export async function toApiError(res: Response, resource: string): Promise<BBC_API_Error> {
	let serverMessage: string | undefined;
	try {
		const body = (await res.json()) as { error?: { message?: string } };
		serverMessage = body?.error?.message;
	} catch {
		// Response had no parseable JSON body; fall back to status text.
	}

	if (res.status === 404) {
		return new BBC_API_Error(serverMessage ?? `${resource} not found`);
	}

	const detail = serverMessage ? `: ${serverMessage}` : '';
	return new BBC_API_Error(`${resource} request failed${detail} (HTTP ${res.status})`);
}

export interface BBCError {
	code: string;
	message: string;
	details?: unknown;
}

export interface BBCByProviderResponse<T> {
	data: Record<string, T[]>;
	count: number;
	error?: BBCError;
}

export interface BBCListResponse<T> {
	data: T[];
	count: number;
	error?: BBCError;
}

export interface BBCPagination {
	page: number;
	pageSize: number;
	total: number;
	totalPages: number;
	hasNextPage: boolean;
	hasPrevPage: boolean;
}

export interface BBCPaginatedByProviderResponse<T> {
	data: Record<string, T[]>;
	error?: BBCError;
	pagination: BBCPagination;
}

export interface BBCPaginatedListResponse<T> {
	data: T[];
	error?: BBCError;
	pagination: BBCPagination;
}

export interface BBCByProviderResult<T> {
	data: Record<string, T[]>;
	count: number;
	total: number;
	pages: number;
	errors: Error[];
}

export interface BBCListResult<T> {
	data: T[];
	count: number;
	total: number;
	pages: number;
	errors: Error[];
}

export interface BBCLink {
	type: 'self' | 'webplatform' | 'publisher' | 'info' | 'retailer' | 'social' | null;
	url: string;
	language: string | null;
	isPrimary: boolean;
	providerId?: string;
}

export interface BBCCover {
	url: string;
	isThumbnail: boolean;
	isPrimary: boolean;
	language: string | null;
	providerId?: string;
}

export interface BBCTitle {
	title: string;
	language: string | null;
	isPrimary: boolean;
}

export interface BBCDescription {
	description: string;
	language: string | null;
	isPrimary: boolean;
}

export interface BBCName {
	name: string;
	language: string | null;
	isPrimary: boolean;
}

export interface BBCTagLabel {
	label: string;
	language: string | null;
	isPrimary: boolean;
}

export interface BBCTag {
	id?: string;
	type: 'genre' | 'theme' | 'demographic' | 'content-warning' | 'other';
	labels: BBCTagLabel[];
	providerId?: string;
}

export interface BBCNamedEntity {
	id?: string;
	names: BBCName[];
	providerId?: string;
}

export interface BBCPerson {
	role: 'author' | 'artist' | 'translator';
	names: BBCName[];
}

export interface BBCMergedPerson {
	providers: string[];
	role: 'author' | 'artist' | 'translator';
	names: BBCName[];
}

export interface BBCTracker {
	trackerId: string;
	externalId: string;
	externalUrl: string;
	trackerName: string;
}

export function trackerById(trackers: BBCTracker[] | null | undefined): Record<string, string> {
	const map: Record<string, string> = {};
	for (const t of trackers ?? []) {
		map[t.trackerId] = t.externalId;
	}
	return map;
}

export interface BBCSeries {
	id: string;
	providerId: string;
	type: 'series' | 'book';
	links: BBCLink[];
	covers: BBCCover[];
	bookType: 'manga' | 'novel' | 'webtoon' | 'audiobook' | null;
	publicationType: 'physical' | 'digital' | null;
	isMature: boolean;
	titles: BBCTitle[];
	descriptions: BBCDescription[];
	people: BBCPerson[];
	publishers: BBCNamedEntity[];
	status: 'ongoing' | 'completed' | 'hiatus' | 'cancelled' | null;
	tags: BBCTag[];
	lastUpdated: string | null;
	rating: number | null;
	ratingCount: number | null;
	language: string | null;
	format: 'epub' | 'fixed-layout' | 'pdf' | null;
	readingDirection: 'rtl' | 'ltr' | null;
	bookCount: number | null;
	chapterCount: number | null;
	magazines: BBCNamedEntity[];
	trackers: BBCTracker[];
}

export interface BBCSeriesDetail extends BBCSeries {
	mappedId: string | null;
	mappedBy: string | null;
	mappedAt: string | null;
	lastFetchedAt: string | null;
	createdAt: string | null;
	updatedAt: string | null;
	editedBy: string | null;
	lastEditedAt: string | null;
}

export interface BBCSeriesMerged extends Omit<BBCSeriesDetail, 'title' | 'providerId'> {
	providers: string[];
	titles: (BBCTitle & { providers: string[] })[];
	descriptions: (BBCDescription & { providers: string[] })[];
	people: BBCMergedPerson[];
	tags: (Omit<BBCTag, 'providerId'> & { providers: string[] })[];
	publishers: (Omit<BBCNamedEntity, 'providerId'> & { providers: string[] })[];
	links: (Omit<BBCLink, 'providerId'> & { providers: string[] })[];
	covers: (Omit<BBCCover, 'providerId'> & { providers: string[] })[];
}

export interface BBCBook {
	id: string;
	providerId: string;
	links: BBCLink[];
	covers: BBCCover[];
	volume: { type: 'volume' | 'chapter'; number: string | null };
	seriesId: string | null;
	titles: BBCTitle[];
	descriptions: BBCDescription[];
	people: BBCPerson[];
	publishers: BBCNamedEntity[];
	releaseDate: string | null;
	isbn: string | null;
	price: number | null;
	currency: string | null;
	isMature: boolean;
	pageCount: number | null;
	tags: BBCTag[];
	rating: number | null;
	ratingCount: number | null;
	language: string | null;
	format: 'epub' | 'fixed-layout' | 'pdf' | null;
	originalPrice: number | null;
	fileSize: number | null;
	bookType: BBCSeries['bookType'];
	publicationType: BBCSeries['publicationType'];
}

export interface BBCBookDetail extends BBCBook {
	lastFetchedAt: string | null;
	createdAt: string | null;
	updatedAt: string | null;
	editedBy: string | null;
	lastEditedAt: string | null;
}

export interface BBCSeriesSearchResult {
	id: BBCSeries['id'];
	providerId: BBCSeries['providerId'];
	links: BBCLink[];
	type: BBCSeries['type'];
	titles: BBCTitle[];
	covers: BBCCover[];
	bookType: BBCSeries['bookType'];
	publicationType: BBCSeries['publicationType'];
	isMature: BBCSeries['isMature'];
	language: BBCSeries['language'];
	trackers: BBCTracker[];
}

export interface BBCBookPage {
	number: number;
	url: string;
	type: string | null;
	height: number | null;
	width: number | null;
	bookId: string;
}

export function primaryCover(covers?: BBCCover[] | null): BBCCover | null {
	if (!covers || covers.length === 0) {
		return null;
	}
	return (
		covers.find((c) => c.isPrimary && !c.isThumbnail) ??
		covers.find((c) => !c.isThumbnail) ??
		covers.find((c) => c.isPrimary) ??
		covers[0] ??
		null
	);
}

export function thumbnailCover(covers?: BBCCover[] | null): BBCCover | null {
	if (!covers || covers.length === 0) {
		return null;
	}
	return (
		covers.find((c) => c.isPrimary && c.isThumbnail) ??
		covers.find((c) => c.isThumbnail) ??
		covers.find((c) => c.isPrimary) ??
		covers[0] ??
		null
	);
}

export function coverUrl(covers?: BBCCover[] | null): string | null {
	return primaryCover(covers)?.url ?? null;
}

export function thumbnailUrl(covers?: BBCCover[] | null): string | null {
	return thumbnailCover(covers)?.url ?? null;
}

export function primaryLinkUrl(links?: BBCLink[] | null): string | null {
	if (!links || links.length === 0) {
		return null;
	}
	const link = links.find((l) => l.type === 'self' || l.isPrimary) ?? links[0];
	return link?.url ?? null;
}

export interface StatusEndpointResult {
	endpoint: string;
	ok: boolean;
	latencyMs: number;
	empty?: boolean;
}

export interface BBCProvider {
	id: string;
	name: string;
	icon: string;
	locale: string;
	colors: { primary: string; secondary: string };
	supportedEndpoints: ProviderEndpoint[];
	enabledByDefault: boolean;
	defaultPriority: number;
	volumePrefix: string | null;
	ignoreErrors: boolean;
	groupId: string | null;
}

export type BBCPeople = BBCSeries['people'];
export type BBCPublishers = BBCSeries['publishers'];
export type BBCTags = BBCSeries['tags'];

export function getPeopleNames(
	people: BBCPeople | undefined | null,
	role: 'author' | 'artist' | 'translator'
): string[] {
	return people?.filter((p) => p.role === role).flatMap((p) => p.names.map((n) => n.name)) ?? [];
}

export function getPublisherNames(publishers: BBCPublishers | undefined): string[] {
	return (
		publishers?.map((publisher) => {
			const primary = publisher?.names?.find((n) => n.isPrimary) ?? publisher?.names?.[0];
			return primary?.name ?? '';
		}) ?? []
	);
}

export function getTagLabels(tags: BBCTags | undefined): string[] {
	return tags?.flatMap((t) => t.labels.map((l) => l.label)) ?? [];
}

export function getTagLabelsByType(
	tags: BBCTags | undefined,
	type: NonNullable<BBCTags>[number]['type']
): string[] {
	return tags?.filter((t) => t.type === type).flatMap((t) => t.labels.map((l) => l.label)) ?? [];
}

export function getMagazineNames(magazines: BBCSeries['magazines'] | undefined): string[] {
	return (
		magazines
			?.flatMap((m) => {
				const primary = m.names?.find((n) => n.isPrimary) ?? m.names?.[0];
				return primary?.name ?? '';
			})
			.filter(Boolean) ?? []
	);
}

export function getPrimaryTitle(titles: BBCTitle[] | null | undefined): string {
	if (!titles || titles.length === 0) return '';
	const primary = titles.find((t) => t.isPrimary) ?? titles[0];
	return primary?.title ?? '';
}

export function isSeriesCoverBook(book: { id: string }): boolean {
	return book.id.endsWith('-series-cover');
}

export function parseBookVolumeName(
	book: Pick<BBCBook, 'volume' | 'titles'>,
	options?: { forcePrefix?: string | null }
): string {
	let volumePrefix: string;
	if (options?.forcePrefix) {
		volumePrefix = options.forcePrefix;
	} else {
		switch (book.volume.type) {
			case 'chapter':
				volumePrefix = 'Chapter';
				break;
			default:
				volumePrefix = 'Volume';
		}
	}

	const volumeNumber = book.volume.number;
	if (volumeNumber) return `${volumePrefix} ${volumeNumber}`;

	return getPrimaryTitle(book.titles);
}

export type BBCSort = 'asc' | 'desc';

export const endpointKeys = [
	'search',
	'series',
	'series-books',
	'book',
	'book-pages',
	'zip',
] as const;
export type ProviderEndpoint = (typeof endpointKeys)[number];

export interface ProviderStatus {
	providerEndpoint: string;
	status: boolean;
	statusText: string;
	latencyMs: number;
	clientError?: boolean;
}

export type InfraCheckKey =
	'database' | 'proxy' | 'descrambler' | 'image_processor' | 'asset_uploader' | 'oauth';

export interface InfraCheck {
	key: InfraCheckKey;
	label: string;
	status: boolean;
	latencyMs: number;
}

export interface InfraStatus {
	ok: boolean;
	timestamp: string;
	checks: InfraCheck[];
}

export const infraCheckLabels: Record<InfraCheckKey, string> = {
	database: 'Database',
	proxy: 'Network proxy',
	descrambler: 'Reader service',
	image_processor: 'Image processing',
	asset_uploader: 'Asset uploads',
	oauth: 'Authentication',
};

export const endpointLabels: Record<ProviderEndpoint, string> = {
	search: 'Search',
	series: 'Series',
	'series-books': 'Series Books',
	book: 'Book',
	'book-pages': 'Book Pages',
	zip: 'Cover Zip',
};

export default class BBC_API {
	readonly apiUrl = BBC_API_URL.origin;
	readonly bookPagesMaxCount = 12;
	readonly zipMaxCount = 6;
	readonly editMaxCount = 40;

	chopArray<T>(array: T[], chunkSize: number): T[][] {
		const result: T[][] = [];

		for (let i = 0; i < array.length; i += chunkSize) {
			result.push(array.slice(i, i + chunkSize));
		}

		return result;
	}

	async search<D extends boolean = false>(
		query: string,
		providers: Provider[] = allProviders.updated,
		options?: {
			detail?: D;
			includeMature?: boolean;
			callback?: (
				result: BBCByProviderResult<D extends true ? BBCSeriesDetail : BBCSeriesSearchResult>
			) => void;
			abortSignal?: AbortController['signal'];
		}
	): Promise<BBCByProviderResult<D extends true ? BBCSeriesDetail : BBCSeriesSearchResult>> {
		type Result = D extends true ? BBCSeriesDetail : BBCSeriesSearchResult;
		const allData: BBCByProviderResult<Result> = {
			data: {},
			count: 0,
			total: 0,
			pages: 0,
			errors: [],
		};

		await Promise.all(
			providers.map(async (provider) => {
				const searchUrl = new URL(`${this.apiUrl}/search`);

				searchUrl.searchParams.set('q', query);
				searchUrl.searchParams.append('provider', provider.id);
				if (options?.detail) {
					searchUrl.searchParams.set('detail', 'true');
				}
				searchUrl.searchParams.append('includeMature', options?.includeMature ? 'true' : 'false');
				searchUrl.searchParams.sort();

				try {
					const res = await fetch(searchUrl, {
						signal: options?.abortSignal,
					});
					const data: BBCByProviderResponse<Result> = await res.json();

					if (!allData.data[provider.id]) allData.data[provider.id] = [];

					if (data.error) {
						allData.errors.push(new BBC_API_Error(`${provider.name}: ${data.error.message}`));
					} else {
						allData.data[provider.id].push(...(data.data[provider.id] || []));
						allData.count += data.count;
					}
				} catch (e) {
					allData.errors.push(new BBC_API_Error(`${provider.name}: ${e}`));
				} finally {
					if (!allData.data[provider.id]) allData.data[provider.id] = [];
					if (!options?.abortSignal?.aborted && options?.callback) options.callback(allData);
				}
			})
		);

		if (!options?.abortSignal?.aborted && options?.callback) options.callback(allData);

		allData.total = allData.count;
		allData.pages = allData.count > 0 ? 1 : 0;

		return allData;
	}

	async getSeries<D extends boolean = false>(
		seriesIds: Record<string, string[]>,
		bookIds?: Record<string, string[]>,
		detail?: D
	): Promise<BBCByProviderResult<D extends true ? BBCSeriesDetail : BBCSeries>> {
		type Result = D extends true ? BBCSeriesDetail : BBCSeries;
		const allData: BBCByProviderResult<Result> = {
			data: {},
			count: 0,
			total: 0,
			pages: 0,
			errors: [],
		};

		try {
			const url = new URL(`${this.apiUrl}/series`);

			if (detail) url.searchParams.set('detail', 'true');

			const appendSeriesIds = (seriesType: BBCSeries['type'], ids: Record<string, string[]>) =>
				Object.entries(ids)
					.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
					.forEach(([providerId, sIds]) =>
						[...new Set(sIds)]
							.sort()
							.forEach((seriesId) =>
								url.searchParams.append(`${seriesType}(${providerId})`, seriesId)
							)
					);

			appendSeriesIds('series', seriesIds);
			if (bookIds) appendSeriesIds('book', bookIds);
			url.searchParams.sort();

			const res = await fetch(url);
			const data: BBCByProviderResponse<Result> = await res.json();

			if (data.error) {
				allData.errors.push(new BBC_API_Error(`${data.error.message}`));
			} else {
				allData.data = data.data;
				allData.count = data.count;
			}

			allData.total = allData.count;
			allData.pages = allData.count > 0 ? 1 : 0;
		} catch (e) {
			allData.errors.push(new BBC_API_Error(`${e}`));
		}

		return allData;
	}

	async getSeriesByProviderId(providerId: string, seriesId: string): Promise<BBCSeriesDetail> {
		const res = await fetch(
			`${this.apiUrl}/discovery/series/${encodeURIComponent(providerId)}/${encodeURIComponent(seriesId)}`
		);
		if (res.ok) {
			const body = (await res.json()) as { data: BBCSeriesDetail };
			return body.data;
		}
		if (res.status === 404) {
			const fallback = await this.getSeries({ [providerId]: [seriesId] }, undefined, true);
			const detail = fallback.data[providerId]?.[0];
			if (!detail) {
				throw fallback.errors[0] ?? new BBC_API_Error('Series not found');
			}
			return detail;
		}
		throw await toApiError(res, 'Series');
	}

	async getBooks<D extends boolean = false>(
		seriesIds: Record<string, string[]>,
		bookIds: Record<string, string[]>,
		sort: BBCSort = 'desc',
		page: number = 1,
		langs: Record<string, string[]> = {},
		detail?: D
	): Promise<BBCByProviderResult<D extends true ? BBCBookDetail : BBCBook>> {
		type Result = D extends true ? BBCBookDetail : BBCBook;
		const allData: BBCByProviderResult<Result> = {
			data: {},
			count: 0,
			total: 0,
			pages: 0,
			errors: [],
		};

		const fetchAll = async (seriesType: BBCSeries['type'], ids: Record<string, string[]>) =>
			await Promise.all(
				Object.entries(ids).map(async ([providerId, sIds]) => {
					const sortedLangs = [...new Set(langs[providerId] ?? [])].sort();
					await Promise.all(
						[...new Set(sIds)].sort().map(async (seriesId) => {
							if (!allData.data[providerId]) allData.data[providerId] = [];

							const booksUrl = new URL(`${this.apiUrl}/books`);

							if (detail) booksUrl.searchParams.set('detail', 'true');
							booksUrl.searchParams.set('sort', sort);
							booksUrl.searchParams.set('page', page.toString());
							booksUrl.searchParams.append(`${seriesType}(${providerId})`, seriesId);

							for (const lang of sortedLangs) {
								booksUrl.searchParams.append(`lang(${providerId})`, lang);
							}

							booksUrl.searchParams.sort();

							try {
								const res = await fetch(booksUrl);
								const data: BBCPaginatedByProviderResponse<Result> = await res.json();

								if (data.error) {
									allData.errors.push(new BBC_API_Error(`${providerId}: ${data.error.message}`));
								} else {
									allData.data[providerId].push(...(data.data[providerId] || []));
									allData.count += (data.data[providerId] || []).length;
									allData.total += data.pagination.total;
									allData.pages = Math.max(allData.pages, data.pagination.totalPages);
								}
							} catch (e) {
								allData.errors.push(new BBC_API_Error(`${providerId}: ${e}`));
							}
						})
					);
				})
			);

		await fetchAll('series', seriesIds);
		await fetchAll('book', bookIds);

		return allData;
	}

	async getBookPages(
		booksIds: Record<string, string[]>
	): Promise<BBCByProviderResult<BBCBookPage>> {
		const allData: BBCByProviderResult<BBCBookPage> = {
			data: {},
			count: 0,
			total: 0,
			pages: 0,
			errors: [],
		};

		await Promise.all(
			Object.entries(booksIds).map(async ([providerId, bIds]) => {
				const sortedIds = [...new Set(bIds)].sort();
				const choppedIds = this.chopArray(sortedIds, this.bookPagesMaxCount);

				await Promise.all(
					choppedIds.map(async (chunk) => {
						if (!allData.data[providerId]) allData.data[providerId] = [];

						const pagesUrl = new URL(`${this.apiUrl}/pages`);

						for (const bookId of chunk) pagesUrl.searchParams.append(`book(${providerId})`, bookId);
						pagesUrl.searchParams.sort();

						try {
							const res = await fetch(pagesUrl);
							const data: BBCByProviderResponse<BBCBookPage> = await res.json();

							if (data.error) {
								allData.errors.push(new BBC_API_Error(`${providerId}: ${data.error.message}`));
							} else {
								allData.data[providerId].push(...(data.data[providerId] || []));
								allData.count += data.count;
							}
						} catch (e) {
							allData.errors.push(new BBC_API_Error(`${providerId}: ${e}`));
						}
					})
				);
			})
		);

		allData.total = allData.count;
		allData.pages = allData.count > 0 ? 1 : 0;

		return allData;
	}

	async getInfraStatus(): Promise<InfraStatus> {
		const res = await fetch(`${this.apiUrl}/status`);
		const body = (await res.json().catch(() => null)) as {
			data?: {
				ok: boolean;
				timestamp: string;
				checks: Record<string, { ok: boolean; latencyMs: number; error?: string }>;
			};
		} | null;

		if (!body?.data) {
			throw new BBC_API_Error(`Infrastructure status check failed (HTTP ${res.status})`);
		}

		const data = body.data;
		const checks = (Object.keys(infraCheckLabels) as InfraCheckKey[])
			.filter((key) => data.checks[key])
			.map((key) => ({
				key,
				label: infraCheckLabels[key],
				status: data.checks[key].ok,
				latencyMs: data.checks[key].latencyMs,
			}));

		return {
			ok: data.ok,
			timestamp: data.timestamp,
			checks,
		};
	}

	async getEndpointStatus(providerId: string, endpoint: ProviderEndpoint): Promise<ProviderStatus> {
		const res = await fetch(
			`${this.apiUrl}/status/${encodeURIComponent(providerId)}/${encodeURIComponent(endpoint)}`
		);
		const body = (await res.json().catch(() => null)) as {
			data: StatusEndpointResult;
			error?: { message?: string };
		} | null;
		if (!res.ok || body?.error) {
			throw new BBC_API_Error(
				body?.error?.message ||
					`Status check failed for "${providerId}/${endpoint}": HTTP ${res.status}`
			);
		}
		const data: StatusEndpointResult = body!.data;
		return {
			providerEndpoint: endpointLabels[endpoint] ?? `GET ${data.endpoint}`,
			status: data.ok,
			statusText: data.empty ? 'No results' : 'Online',
			latencyMs: data.latencyMs,
		};
	}

	async fetchProviders(bustCache?: boolean): Promise<Provider[]> {
		const url = `${this.apiUrl}/providers${bustCache ? `?t=${Date.now()}` : ''}`;
		const res = await fetch(url);
		if (!res.ok) {
			throw await toApiError(res, 'Providers');
		}
		const { data } = (await res.json()) as { data: BBCProvider[] };
		return data.map((p) => ({
			...p,
			priority: p.defaultPriority,
			enabled: p.enabledByDefault,
			groupId: p.groupId,
		})) as unknown as Provider[];
	}

	async getCovers(
		urls: string[],
		callback?: (progress: number) => void
	): Promise<(Uint8Array<ArrayBufferLike> | undefined)[]> {
		const allImages: (Uint8Array<ArrayBufferLike> | undefined)[] = new Array(urls.length);
		const countByUrl = new Map<string, number>();
		for (const url of urls) {
			countByUrl.set(url, (countByUrl.get(url) ?? 0) + 1);
		}

		const uniqueSortedUrls = Array.from(countByUrl.keys()).sort();
		const choppedUrls = this.chopArray(uniqueSortedUrls, this.zipMaxCount);
		const imagesByUrl = new Map<string, Uint8Array<ArrayBufferLike>>();

		let progress = 0;

		await Promise.all(
			choppedUrls.map(async (chunk) => {
				const zipUrl = new URL(`${this.apiUrl}/zip`);

				for (const url of chunk) zipUrl.searchParams.append('url', url);

				const response = await fetch(zipUrl);
				const zipBuffer = await response.arrayBuffer();
				const zip = new Uint8Array(zipBuffer);
				const unzipped = unzipSync(zip);

				for (const filename in unzipped) {
					const image = unzipped[filename];
					const chunkIndex = parseInt(filename.split('.')[0]) - 1;
					const url = chunk[chunkIndex];
					if (url !== undefined) {
						imagesByUrl.set(url, image);
					}
				}

				for (const url of chunk) {
					progress += countByUrl.get(url) ?? 0;
				}

				callback?.(progress);
			})
		);

		for (let i = 0; i < urls.length; i++) {
			allImages[i] = imagesByUrl.get(urls[i]);
		}

		return allImages;
	}

	async editBooks(
		books: { providerId: string; book: BBCBook }[]
	): Promise<BBCByProviderResult<BBCBookDetail>> {
		const allData: BBCByProviderResult<BBCBookDetail> = {
			data: {},
			count: 0,
			total: 0,
			pages: 0,
			errors: [],
		};
		const chunks = this.chopArray(books, this.editMaxCount);

		await Promise.all(
			chunks.map(async (chunk) => {
				try {
					const res = await fetch(`${this.apiUrl}/edit/books`, {
						method: 'PATCH',
						headers: { 'Content-Type': 'application/json', ...userState.headers },
						body: JSON.stringify({
							books: chunk.map(({ providerId, book }) => ({
								providerId,
								id: book.id,
								seriesId: book.seriesId,
								volume: { number: book.volume.number },
							})),
						}),
					});

					const { data } = await res.json();

					for (const f of data.failed) {
						allData.errors.push(new BBC_API_Error(`${f.providerId}/${f.id}: ${f.error.message}`));
					}
				} catch (e) {
					allData.errors.push(new BBC_API_Error(`${e}`));
				}
			})
		);

		return allData;
	}

	async getMappedSeries(
		providerId: string,
		seriesId: string
	): Promise<BBCListResult<BBCSeriesDetail>> {
		const allData: BBCListResult<BBCSeriesDetail> = {
			data: [],
			count: 0,
			total: 0,
			pages: 0,
			errors: [],
		};

		try {
			const res = await fetch(
				`${this.apiUrl}/map/series/${encodeURIComponent(providerId)}/${encodeURIComponent(seriesId)}`
			);
			const data: BBCListResponse<BBCSeriesDetail> = await res.json();

			if (data.error) {
				allData.errors.push(new BBC_API_Error(data.error.message));
			} else {
				allData.data = data.data;
				allData.count = data.count;
			}

			allData.total = allData.count;
			allData.pages = allData.count > 0 ? 1 : 0;
		} catch (e) {
			allData.errors.push(new BBC_API_Error(`${e}`));
		}

		return allData;
	}

	async getSeriesByMappedId(mappedId: string): Promise<BBCByProviderResult<BBCSeriesDetail>> {
		const allData: BBCByProviderResult<BBCSeriesDetail> = {
			data: {},
			count: 0,
			total: 0,
			pages: 0,
			errors: [],
		};

		try {
			const res = await fetch(`${this.apiUrl}/map/series/${encodeURIComponent(mappedId)}`);
			const data: BBCByProviderResponse<BBCSeriesDetail> = await res.json();

			if (data.error) {
				allData.errors.push(new BBC_API_Error(data.error.message));
			} else {
				allData.data = data.data;
				allData.count = data.count;
			}

			allData.total = allData.count;
			allData.pages = allData.count > 0 ? 1 : 0;
		} catch (e) {
			allData.errors.push(new BBC_API_Error(`${e}`));
		}

		return allData;
	}

	async mapSeries(
		series: { providerId: string; id: string }[],
		mappedId?: string
	): Promise<BBCByProviderResult<BBCSeriesDetail>> {
		const allData: BBCByProviderResult<BBCSeriesDetail> = {
			data: {},
			count: 0,
			total: 0,
			pages: 0,
			errors: [],
		};

		// Fetch each provider series' full detail (incl. description) and store it
		// before mapping, so the merged record isn't left with sparse search data.
		// Best-effort: a fetch failure must not block the mapping itself.
		const grouped: Record<string, string[]> = {};
		for (const s of series) {
			(grouped[s.providerId] ??= []).push(s.id);
		}
		try {
			await this.getSeries(grouped, undefined, true);
		} catch (e) {
			console.warn('Failed to prefetch series before mapping:', e);
		}

		const chunks = this.chopArray(series, this.editMaxCount);

		await Promise.all(
			chunks.map(async (chunk) => {
				try {
					const body: Record<string, unknown> = { series: chunk };
					if (mappedId) {
						body.mappedId = mappedId;
					}
					const res = await fetch(`${this.apiUrl}/map/series`, {
						method: 'PATCH',
						headers: { 'Content-Type': 'application/json', ...userState.headers },
						body: JSON.stringify(body),
					});

					const { data } = await res.json();

					for (const f of data.failed) {
						allData.errors.push(new BBC_API_Error(`${f.providerId}/${f.id}: ${f.error.message}`));
					}
				} catch (e) {
					allData.errors.push(new BBC_API_Error(`${e}`));
				}
			})
		);

		return allData;
	}

	async unmapSeries(providerId: string, seriesId: string): Promise<void> {
		const res = await fetch(
			`${this.apiUrl}/map/series/${encodeURIComponent(providerId)}/${encodeURIComponent(seriesId)}`,
			{
				method: 'DELETE',
				headers: userState.headers,
			}
		);
		if (!res.ok) {
			throw await toApiError(res, 'Series');
		}
	}

	async getDiscoverySeriesMapped(mappedId: string): Promise<{ data: BBCSeriesMerged }> {
		const res = await fetch(`${this.apiUrl}/discovery/series/${encodeURIComponent(mappedId)}`);
		if (!res.ok) {
			throw await toApiError(res, 'Mapped series');
		}
		return await res.json();
	}

	async getDiscovery(): Promise<{
		newlyAddedBooks: BBCBookDetail[];
		newlyAddedSeries: (BBCSeriesDetail | BBCSeriesMerged)[];
		newlyMergedSeries: (BBCSeriesDetail | BBCSeriesMerged)[];
		recentlyReleasedBooks: BBCBookDetail[];
	}> {
		const res = await fetch(`${this.apiUrl}/discovery`);
		if (!res.ok) throw await toApiError(res, 'Discovery');
		const json = await res.json();
		return json.data;
	}

	async searchMergedSeries(
		query: string,
		mature: boolean,
		page: number = 1
	): Promise<BBCPaginatedListResponse<BBCSeriesDetail | BBCSeriesMerged>> {
		const url = new URL(`${this.apiUrl}/discovery/search`);
		url.searchParams.set('q', query);
		url.searchParams.set('mature', mature.toString());
		url.searchParams.set('page', page.toString());
		url.searchParams.sort();

		const res = await fetch(url);
		if (!res.ok) throw await toApiError(res, 'Discovery search');
		return res.json();
	}

	private async fetchPaginated<T>(url: string, page: number): Promise<BBCPaginatedListResponse<T>> {
		const res = await fetch(`${url}?page=${page}`);
		if (!res.ok) throw await toApiError(res, 'Discovery data');
		return res.json();
	}

	async getDiscoverySeriesMerged(
		page: number = 1
	): Promise<BBCPaginatedListResponse<BBCSeriesDetail | BBCSeriesMerged>> {
		return this.fetchPaginated(`${this.apiUrl}/discovery/series/merged`, page);
	}

	async getDiscoverySeriesNew(
		page: number = 1
	): Promise<BBCPaginatedListResponse<BBCSeriesDetail | BBCSeriesMerged>> {
		return this.fetchPaginated(`${this.apiUrl}/discovery/series/new`, page);
	}

	async getDiscoveryBooksNew(page: number = 1): Promise<BBCPaginatedListResponse<BBCBookDetail>> {
		return this.fetchPaginated(`${this.apiUrl}/discovery/books/new`, page);
	}

	async getDiscoveryBooksReleased(
		page: number = 1
	): Promise<BBCPaginatedListResponse<BBCBookDetail>> {
		return this.fetchPaginated(`${this.apiUrl}/discovery/books/released`, page);
	}
}
