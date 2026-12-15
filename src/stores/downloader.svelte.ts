import { appState, addAppError } from './app.svelte.ts';
import BBC_API from '../api/bbc.ts';
import type { BBCBook, BBCBookPage, BBCSeries, BBCSort } from '../api/bbc.ts';
import {
	getPeopleNames,
	getPublisherNames,
	getTagLabels,
	getTagLabelsByType,
	getMagazineNames,
	getPrimaryTitle,
	coverUrl,
	thumbnailUrl,
	primaryLinkUrl,
	trackerById,
	isSeriesCoverBook,
	parseBookVolumeName,
} from '../api/bbc.ts';
import allProviders, { sortProviders, type Provider } from './providers.svelte.ts';
import { wsrvApi, getImageInfo } from '../utils';
import { SvelteDate, SvelteMap, SvelteSet } from 'svelte/reactivity';
import {
	filterFilename,
	getAllSvelteSearchParams,
	getLocaleName,
	natsort,
	volumeNatSort,
	replaceTextVariables,
	sleep,
	bytesToHumanReadable,
} from '../utils';
import {
	textVariables,
	bookSortBySetting,
	bookDisplayTextSetting,
	automaticCropSetting,
	cropFormatSetting,
	cropQualitySetting,
	coverFilenameSetting,
	coverPathSetting,
	zipFilenameSetting,
	copyFormatSetting,
	zipThreshold,
	userSettings,
	editAutoSyncSetting,
	autoMapSetting,
} from './settings.svelte.ts';
import { ALLOWED_EDIT_ROLES } from '../config/constants.ts';
import { type FileSystem } from './filesystem.svelte.ts';
import { PROVIDER_LOCALE_PARAM_KEY, PROVIDER_PARAM_KEY } from '../config/constants.ts';
import { fileTypeFromBuffer } from 'file-type';
import fileSaver from 'file-saver';
import { zipSync } from 'fflate';
import userState from './user.svelte.ts';
import { MAX_SELECTED_SEARCH_RESULTS } from '../config/constants.ts';

export interface Series extends BBCSeries {
	provider: Provider;
}

export interface Book extends BBCBook {
	cover: string;
	thumbnail: string;
	coverFallbacks?: string[];
	provider: Provider;
	volumeName: string;
	displayText: string;
	coverFormat?: string;
	coverHeight?: number;
	coverWidth?: number;
	coverIsCropped?: boolean;
	originalCover?: string;
	originalThumbnail?: string;
	originalWidth?: number;
	chromaSubsampling?: string;
	coverQualityScore?: number;
	selectedPage?: number;
}

export interface BookPage extends BBCBookPage {
	provider: Provider;
}

export interface OpenedImage {
	url: string;
	percentage: number;
	provider: Provider;
	name: string;
	scaleFactor: number;
}

class Downloader {
	private readonly MAX_SELECTED_SERIES = MAX_SELECTED_SEARCH_RESULTS;
	private readonly MAX_COMPARE_BOOKS = 6;
	private readonly THUMBNAIL_DATA = {
		width: 336,
		output: 'jpg',
		quality: 60,
	} as const;

	private readonly api = new BBC_API();

	isFetching = $state<boolean>(false);
	allSeriesIds = $state<Record<string, string[]>>({});
	allBookIds = $state<Record<string, string[]>>({});
	sortOrder = $state<BBCSort>('asc');
	automaticCoverQualityEnabled = $state<boolean>(true);
	page = $state<number>(1);
	maxPage = $state<number>(1);
	incrementPages = $state<boolean>(false);
	fetchedPages = $state<number[]>([]);
	allBooks = $state<Book[]>([]);
	allSeries = $state<Series[]>([]);
	selectedBooks = $state<Book[]>([]);
	lastToggledBook = $state<Book>();
	providers = $state<Provider[]>([]);
	selectedProviders = $state<Provider[]>([]);
	openedImages = $state<OpenedImage[]>([]);
	openedImageData = $state({
		targetOffsetX: 0,
		targetOffsetY: 0,
		targetScale: 1.0,
		minScale: 0.3,
		maxScale: 100.0,
		smoothing: 0.25,
	});
	knownFilenames = $state<Record<string, number>>({});
	downloadProgress = $state<number>();
	copyValues = new SvelteMap<string, boolean | null>();
	allBookPages = $state<BookPage[]>([]);
	selectedBookPage = $state<number>(0);
	selectedLanguages = $state<SvelteSet<string>>(new SvelteSet());
	allAvailableLanguages = $state<string[]>([]);

	fileSystem = $state<FileSystem | null>(null);

	mbId = $state<string | null>(null);
	autoSelectedLangForMulti = false;

	isNextPage = $derived<boolean>(this.page < this.maxPage);
	canBeAutomaticallyPicked = $derived<boolean>(
		this.automaticallyPickCovers(this.allBooks).length !== this.allBooks.length
	);
	filteredBooks = $derived.by(() => {
		let books = [...this.allBooks];
		if (this.automaticCoverQualityEnabled) books = this.automaticallyPickCovers(books);
		return books;
	});

	private computeLangParams(): Record<string, string[]> {
		const langs = [...this.selectedLanguages];
		if (!langs.length) return {};
		const result: Record<string, string[]> = {};
		for (const provider of this.selectedProviders) {
			result[provider.id] = langs;
		}
		return result;
	}
	sortedFilteredBooks = $derived<Book[]>(
		[...this.filteredBooks].sort((a, b) => this.sortBookNaturally(a, b))
	);
	sortedSelectedBooks = $derived<Book[]>(
		[...this.selectedBooks].sort((a, b) => this.sortBookNaturally(a, b))
	);
	isSomeSelected = $derived<boolean>(this.selectedBooks.length > 0);
	isAllSelected = $derived<boolean>(this.filteredBooks.length === this.selectedBooks.length);
	croppingAvailable = $derived<boolean>(this.filteredBooks.some((b) => this.coverCanBeCropped(b)));
	shouldCrop = $derived<boolean>(this.selectedBooks.some((b) => this.coverShouldBeCropped(b)));
	selectedCanBeCropped = $derived<boolean>(
		this.selectedBooks.some((b) => this.coverCanBeCropped(b))
	);
	selectedBooksToCompare = $derived<Book[]>(
		this.sortedSelectedBooks.slice(0, this.MAX_COMPARE_BOOKS)
	);
	downloadProgressPercentage = $derived<number>(
		Math.ceil(((this.downloadProgress || 0) / this.selectedBooks.length) * 100)
	);
	isDownloading = $derived<boolean>(this.downloadProgress !== undefined);
	maxBookPage = $derived<number>(Math.max(0, ...this.allBookPages.map((p) => p.number)));
	maxBookPageArray = $derived<number[]>(Array.from({ length: this.maxBookPage + 1 }, (_, i) => i));
	canChangeBookPage = $derived<boolean>(
		this.selectedProviders.some((p) => p.supportedEndpoints.includes('book-pages')) &&
			this.maxBookPage > 0
	);

	isEditMode = $state<boolean>(false);
	editedBooks = $state<Book[]>([]);
	applyingEdits = $state<boolean>(false);

	booksByVolumeCounts = $derived.by(() => {
		const counts = new SvelteMap<string, number>();
		const booksByVolume = this.getBooksByVolume(this.allBooks);

		for (const [volumeName, volumeBooks] of booksByVolume) {
			counts.set(volumeName, volumeBooks.length);
		}

		return counts;
	});

	volumeNatSort(a: string, b: string, order: BBCSort = 'asc'): number {
		return volumeNatSort(a, b, order);
	}

	private sortBookNaturally(a: Book, b: Book): number {
		const sortBy = bookSortBySetting.value;
		const order = this.sortOrder;
		const seriesCoverDiff = Number(isSeriesCoverBook(b)) - Number(isSeriesCoverBook(a));

		switch (sortBy) {
			case 'volume': {
				if (seriesCoverDiff !== 0) return seriesCoverDiff;
				const volDiff = volumeNatSort(a.volumeName, b.volumeName, order);
				if (volDiff !== 0) return volDiff;
				return volumeNatSort(getPrimaryTitle(a.titles), getPrimaryTitle(b.titles), order);
			}
			case 'title': {
				if (seriesCoverDiff !== 0) return seriesCoverDiff;
				return volumeNatSort(getPrimaryTitle(a.titles), getPrimaryTitle(b.titles), order);
			}
			case 'provider': {
				const provDiff =
					order === 'asc'
						? natsort(a.provider.name, b.provider.name)
						: natsort(b.provider.name, a.provider.name);
				if (provDiff !== 0) return provDiff;
				if (seriesCoverDiff !== 0) return seriesCoverDiff;
				const volDiff = volumeNatSort(a.volumeName, b.volumeName, order);
				if (volDiff !== 0) return volDiff;
				return volumeNatSort(getPrimaryTitle(a.titles), getPrimaryTitle(b.titles), order);
			}
			default: {
				if (seriesCoverDiff !== 0) return seriesCoverDiff;
				return volumeNatSort(a.volumeName, b.volumeName, order);
			}
		}
	}

	private coverCanBeCropped(b: Book): boolean {
		return (
			b.coverIsCropped ||
			(!!b.coverWidth &&
				!!b.coverHeight &&
				this.calculateCropAmount(b.coverWidth, b.coverHeight) !== undefined)
		);
	}

	private coverShouldBeCropped(b: Book): boolean {
		return (
			!!b.coverWidth &&
			!!b.coverHeight &&
			this.calculateCropAmount(b.coverWidth, b.coverHeight) !== undefined &&
			!b.coverIsCropped
		);
	}

	private calculateCropAmount(width: number, height: number): number | undefined {
		const aspect = Math.floor((width / height) * 100) / 100;

		if (width >= 880 && width <= 964 && height === 1200) return 120;
		if (width >= 220 && width <= 241 && height === 300) return 30;
		if (width === 2056 && height === 2560) return 256;
		if (height > 4000 && aspect >= 0.73 && aspect < 0.8) return -355;
		if (width > 2000 && height > 2000 && aspect >= 0.73 && aspect < 0.8) return -211;
		if (width < 2000 && height > 2000 && aspect >= 0.73 && aspect < 0.8) return -224;
	}

	private getCoverQualityScore(book: Book): number {
		const formatScores: Record<string, number> = {
			png: 9,
			jpeg: 6,
			jpg: 6,
			webp: 3,
		};

		const chromaScores: Record<string, number> = {
			'4:4:4': 8,
			'4:2:2': 6,
			'4:2:0': 4,
		};

		const resolution = (book.coverWidth || 0) * (book.coverHeight || 0);
		const resScore = Math.floor(Math.sqrt(resolution) / 20);

		const formatKey = book.coverFormat?.toLowerCase();
		const formatScore = formatKey ? formatScores[formatKey] || 0 : 0;

		let chromaScore = 8;
		const isJpeg = formatKey === 'jpeg' || formatKey === 'jpg';
		if (isJpeg && book.chromaSubsampling) {
			chromaScore = chromaScores[book.chromaSubsampling] || 4;
		}

		const totalScore = resScore + formatScore + chromaScore;
		return Math.round(totalScore / 2);
	}

	getBookSeries(book: Book) {
		return this.allSeries.find((s) => s.id === book.seriesId && s.provider.id === book.provider.id);
	}

	private parseTextVariables(
		text: string,
		options: { book?: Book; extension?: string } = {}
	): string {
		const { book, extension } = options;
		const vars: [string, string][] = [];
		const currentDate = new SvelteDate();
		const date = currentDate.toISOString().split('T')[0];
		const time = currentDate.toISOString().split('T')[1].split('.')[0].replaceAll(':', '-');
		const datetime = `${date}_${time}`;

		vars.push([textVariables.date, date]);
		vars.push([textVariables.time, time]);
		vars.push([textVariables.datetime, datetime]);

		if (book) {
			vars.push([textVariables.coverUrl, book.cover]);
			vars.push([textVariables.volumeName, book.volumeName]);
			vars.push([textVariables.volumeNumber, book.volume.number || '0']);
			vars.push([textVariables.bookTitle, getPrimaryTitle(book.titles)]);
			vars.push([textVariables.bookUrl, primaryLinkUrl(book.links) ?? '']);
			vars.push([textVariables.bookId, book.id]);
			vars.push([textVariables.providerName, book.provider.name]);
			vars.push([textVariables.providerId, book.provider.id]);
			vars.push([textVariables.providerLanguageName, getLocaleName(book.provider.locale)]);
			vars.push([textVariables.providerLanguageCode, book.provider.locale]);
			vars.push([textVariables.bookPageNumber, (book.selectedPage || 0).toString()]);
			vars.push([textVariables.bookPageName, book.selectedPage ? `Page ${book.selectedPage}` : '']);

			vars.push([textVariables.bookPrice, book.price?.toString() ?? '']);
			vars.push([textVariables.bookCurrency, book.currency ?? '']);
			vars.push([textVariables.bookIsbn, book.isbn ?? '']);
			vars.push([textVariables.bookReleaseDate, book.releaseDate ?? '']);
			vars.push([textVariables.bookPageCount, book.pageCount?.toString() ?? '']);
			vars.push([
				textVariables.bookDescription,
				book.descriptions?.find((d) => d.isPrimary)?.description ??
					book.descriptions?.[0]?.description ??
					'',
			]);
			vars.push([textVariables.bookAuthors, getPeopleNames(book.people, 'author').join(', ')]);
			vars.push([textVariables.bookArtists, getPeopleNames(book.people, 'artist').join(', ')]);
			vars.push([textVariables.bookPublisher, getPublisherNames(book.publishers).join(', ')]);
			vars.push([textVariables.bookTags, getTagLabels(book.tags).join(', ')]);
			vars.push([textVariables.bookRating, book.rating?.toString() ?? '']);
			vars.push([textVariables.bookRatingCount, book.ratingCount?.toString() ?? '']);
			vars.push([textVariables.bookLanguageCode, book.language ?? '']);
			vars.push([textVariables.bookLanguageName, getLocaleName(book.language ?? '')]);
			vars.push([
				textVariables.bookTranslator,
				getPeopleNames(book.people, 'translator').join(', '),
			]);
			vars.push([textVariables.bookFormat, book.format ?? '']);
			vars.push([textVariables.bookOriginalPrice, book.originalPrice?.toString() ?? '']);
			vars.push([textVariables.bookFileSize, bytesToHumanReadable(book.fileSize)]);
			const bookSeries = this.getBookSeries(book);
			if (bookSeries) {
				vars.push([textVariables.seriesTitle, getPrimaryTitle(bookSeries.titles)]);
				vars.push([textVariables.seriesThumbnailUrl, thumbnailUrl(bookSeries.covers) || '']);
				vars.push([textVariables.seriesCoverUrl, coverUrl(bookSeries.covers) || '']);
				vars.push([textVariables.seriesPublicationType, bookSeries.publicationType || 'digital']);
				vars.push([textVariables.seriesBookType, bookSeries.bookType || '']);
				vars.push([textVariables.seriesType, bookSeries.type]);
				vars.push([textVariables.seriesId, bookSeries.id]);
				vars.push([
					textVariables.seriesDescription,
					bookSeries.descriptions?.find((d) => d.isPrimary)?.description ??
						bookSeries.descriptions?.[0]?.description ??
						'',
				]);
				vars.push([
					textVariables.seriesAuthors,
					getPeopleNames(bookSeries.people, 'author').join(', '),
				]);
				vars.push([
					textVariables.seriesArtists,
					getPeopleNames(bookSeries.people, 'artist').join(', '),
				]);
				vars.push([
					textVariables.seriesPublisher,
					getPublisherNames(bookSeries.publishers).join(', '),
				]);
				vars.push([textVariables.seriesTags, getTagLabels(bookSeries.tags).join(', ')]);
				vars.push([textVariables.seriesStatus, bookSeries.status ?? '']);
				vars.push([textVariables.seriesRating, bookSeries.rating?.toString() ?? '']);
				vars.push([textVariables.seriesRatingCount, bookSeries.ratingCount?.toString() ?? '']);
				vars.push([textVariables.seriesLanguageCode, bookSeries.language ?? '']);
				vars.push([textVariables.seriesLanguageName, getLocaleName(bookSeries.language ?? '')]);
				vars.push([
					textVariables.seriesTranslator,
					getPeopleNames(bookSeries.people, 'translator').join(', '),
				]);
				vars.push([textVariables.seriesFormat, bookSeries.format ?? '']);
				vars.push([textVariables.seriesReadingDirection, bookSeries.readingDirection ?? '']);
				vars.push([textVariables.seriesBookCount, bookSeries.bookCount?.toString() ?? '']);
				vars.push([textVariables.seriesChapterCount, bookSeries.chapterCount?.toString() ?? '']);
				vars.push([
					textVariables.seriesMagazine,
					getMagazineNames(bookSeries.magazines).join(', '),
				]);
				vars.push([
					textVariables.seriesGenre,
					getTagLabelsByType(bookSeries.tags, 'genre').join(', '),
				]);
				vars.push([
					textVariables.seriesAltTitles,
					bookSeries.titles
						?.filter((t) => !t.isPrimary)
						.map((t) => t.title)
						.join(', ') ?? '',
				]);
				const trackerMap = trackerById(bookSeries.trackers);
				vars.push([textVariables.seriesAlId, trackerMap['al'] ?? '']);
				vars.push([textVariables.seriesApId, trackerMap['ap'] ?? '']);
				vars.push([textVariables.seriesMuId, trackerMap['mu'] ?? '']);
				vars.push([textVariables.seriesNuId, trackerMap['nu'] ?? '']);
				vars.push([textVariables.seriesKtId, trackerMap['kt'] ?? '']);
				vars.push([textVariables.seriesMalId, trackerMap['mal'] ?? '']);
				vars.push([textVariables.seriesMbId, trackerMap['mb'] ?? '']);
				vars.push([textVariables.seriesShikiId, trackerMap['shiki'] ?? '']);
				vars.push([textVariables.seriesLastUpdated, bookSeries.lastUpdated ?? '']);
			} else {
				vars.push([textVariables.seriesId, book.seriesId || '0']);
			}

			vars.push([textVariables.coverQualityScore, book.coverQualityScore?.toString() || '0']);
			vars.push([textVariables.coverWidth, book.coverWidth?.toString() || '0']);
			vars.push([textVariables.coverHeight, book.coverHeight?.toString() || '0']);
			vars.push([textVariables.coverCropStatus, book.coverIsCropped ? 'cropped' : 'uncropped']);
		}

		if (extension) {
			vars.push([textVariables.fileExtension, extension]);
		}

		return replaceTextVariables(text, vars);
	}

	private getBooksByVolume(books: Book[]) {
		const booksByVolume = new SvelteMap<string, Book[]>();
		for (const book of books) {
			if (!booksByVolume.has(book.volumeName)) {
				booksByVolume.set(book.volumeName, []);
			}
			booksByVolume.get(book.volumeName)?.push(book);
		}
		return booksByVolume;
	}

	private automaticallyPickCovers(books: Book[]): Book[] {
		const booksByVolume = this.getBooksByVolume(books);

		const booksToKeep = new SvelteSet<Book>();
		for (const [, volumeBooks] of booksByVolume) {
			if (volumeBooks.length === 1) {
				booksToKeep.add(volumeBooks[0]);
				continue;
			}

			volumeBooks.sort((a, b) => {
				if (this.selectedBookPage > 0) {
					if (
						a.provider.supportedEndpoints.includes('book-pages') &&
						!b.provider.supportedEndpoints.includes('book-pages')
					)
						return -1;
					if (
						!a.provider.supportedEndpoints.includes('book-pages') &&
						b.provider.supportedEndpoints.includes('book-pages')
					)
						return 1;
				}

				const qualityA = a.coverQualityScore || 0;
				const qualityB = b.coverQualityScore || 0;
				if (qualityA !== qualityB) return qualityB - qualityA;

				return a.provider.priority - b.provider.priority;
			});

			booksToKeep.add(volumeBooks[0]);
		}

		return books.filter((book) => booksToKeep.has(book));
	}

	private parseVolumeName(book: BBCBook, options?: { forcePrefix?: string | null }): string {
		return parseBookVolumeName(book, options);
	}

	private async copyLinksToClipboard(books: Book[], copyId: string): Promise<void> {
		const text = books
			.map((b) => this.parseTextVariables(copyFormatSetting.value, { book: b }))
			.join('');

		await navigator.clipboard.writeText(text).then(
			() => {
				this.copyValues.set(copyId, true);
				console.debug('Copied links to clipboard');
			},
			() => {
				this.copyValues.set(copyId, false);
				addAppError(new Error('Failed to copy links to clipboard'));
			}
		);
	}

	get maxCompareBooks(): number {
		return this.MAX_COMPARE_BOOKS;
	}

	private throwOnSmallImage(width: number, height: number): void {
		if (width <= 1 && height <= 1) throw new Error('Image is too small');
	}

	private async resolveImageInfo(book: Book): Promise<ReturnType<typeof getImageInfo> | null> {
		try {
			const info = await getImageInfo(book.cover);
			this.throwOnSmallImage(info.width, info.height);
			if (info) return info;
		} catch (e) {
			console.warn(`Downloader: failed to get info from "${book.cover}"`, e);
		}

		for (const fallbackUrl of book.coverFallbacks ?? []) {
			try {
				const info = await getImageInfo(fallbackUrl);
				this.throwOnSmallImage(info.width, info.height);
				book.cover = fallbackUrl;
				book.thumbnail = wsrvApi.getUrl(book.cover, this.THUMBNAIL_DATA).href;
				console.log(`Downloader: cover fallback succeeded for ${book.id} via ${fallbackUrl}`);
				return info;
			} catch (e) {
				console.warn(`Downloader: failed to get info from "${fallbackUrl}"`, e);
			}
		}

		return null;
	}

	async fetchSeries(): Promise<void> {
		if (this.isFetching) return;

		this.isFetching = true;

		try {
			const response = await this.api.getSeries(this.allSeriesIds, this.allBookIds);

			if (response.errors.length > 0) response.errors.forEach((e) => addAppError(e));

			Object.entries(response.data).forEach(([providerId, series]) => {
				const provider = this.providers.find((p) => p.id === providerId);

				if (!provider) return;

				this.allSeries.push(...series.map((s) => ({ ...s, provider })));
			});
		} catch (e) {
			addAppError(new Error('Failed to fetch series', e as Error));
		}

		this.isFetching = false;
	}

	async fetchBooks(): Promise<void> {
		if (this.isFetching) return;

		this.isFetching = true;

		if (!Object.keys(this.allSeriesIds).length && !Object.keys(this.allBookIds).length) {
			this.isFetching = false;
			return;
		}

		try {
			const pagesToFetch = this.incrementPages
				? new Array(this.page)
						.fill(0)
						.map((_, i) => i + 1)
						.filter((p) => !this.fetchedPages.includes(p))
				: [this.page];

			for (const currentPage of pagesToFetch) {
				const selectedIds = new SvelteSet(this.selectedProviders.map((p) => p.id));
				const seriesIds = Object.fromEntries(
					Object.entries(this.allSeriesIds).filter(([id]) => selectedIds.has(id))
				);
				const bookIds = Object.fromEntries(
					Object.entries(this.allBookIds).filter(([id]) => selectedIds.has(id))
				);

				const response = await this.api.getBooks(
					seriesIds,
					bookIds,
					this.sortOrder,
					currentPage,
					this.computeLangParams()
				);

				this.fetchedPages.push(currentPage);
				this.maxPage = Math.max(this.maxPage, response.pages);

				if (response.errors.length > 0) response.errors.forEach((e) => addAppError(e));

				if (response.count > 0) {
					let newBooks: Book[] = [];
					const existingBookKeys = new SvelteSet(
						this.allBooks.map((b) => `${b.provider.id}::${b.id}`)
					);

					for (const provider of this.selectedProviders) {
						if (response.data[provider.id]) {
							const uniqueProviderBooks = response.data[provider.id].filter((book) => {
								const key = `${provider.id}::${book.id}`;
								if (existingBookKeys.has(key)) return false;
								existingBookKeys.add(key);
								return true;
							});

							newBooks.push(
								...uniqueProviderBooks.map((book) => {
									const data: Book = {
										...book,
										provider,
										cover: coverUrl(book.covers) ?? '',
										coverFallbacks: (book.covers ?? [])
											.filter((c) => !c.isThumbnail && c.url !== coverUrl(book.covers))
											.map((c) => c.url),
										volumeName: this.parseVolumeName(book, {
											forcePrefix: provider.volumePrefix,
										}),
										displayText: this.parseVolumeName(book, {
											forcePrefix: provider.volumePrefix,
										}),
										thumbnail: wsrvApi.getUrl(coverUrl(book.covers) ?? '', this.THUMBNAIL_DATA)
											.href,
									};

									data.displayText = this.parseTextVariables(bookDisplayTextSetting.value, {
										book: data,
									});

									return data;
								})
							);
						}

						if (provider.supportedEndpoints.includes('book-pages')) {
							try {
								const newBookIds = newBooks
									.filter((b) => b.provider.id === provider.id)
									.map((b) => b.id);
								if (newBookIds.length > 0) {
									const bookPages = await this.api.getBookPages({ [provider.id]: newBookIds });

									if (!provider.ignoreErrors && bookPages.errors.length > 0) {
										bookPages.errors.forEach((e) => addAppError(e));
									}

									this.allBookPages.push(
										...(bookPages.data[provider.id] ?? []).map((p) => ({
											...p,
											provider,
										}))
									);
								}
							} catch (e) {
								if (!provider.ignoreErrors) {
									addAppError(new Error('Failed to change book preview page', e as Error));
								}
							}
						}
					}

					if (this.canChangeBookPage) {
						newBooks = newBooks.map((b) => {
							const data: Book = { ...b };
							const bookPages = this.allBookPages.filter(
								(p) => p.bookId === b.id && p.provider.id === b.provider.id
							);

							if (bookPages.length > 0) {
								const selectedPage =
									bookPages.find((p) => p.number === this.selectedBookPage) ||
									bookPages[bookPages.length - 1];
								if (selectedPage) {
									data.selectedPage = selectedPage.number;
									data.cover = selectedPage.url;
									data.thumbnail = wsrvApi.getUrl(data.cover, this.THUMBNAIL_DATA).href;
								}
							}

							return data;
						});
					}

					await Promise.all(
						newBooks.map(async (book) => {
							try {
								const info = await this.resolveImageInfo(book);
								if (!info) throw new Error('Failed to fetch cover info');
								book.coverFormat = info.format;
								book.coverHeight = info.height;
								book.coverWidth = info.width;
								book.chromaSubsampling = info.chromaSubsampling;
								book.coverQualityScore = this.getCoverQualityScore(book);
							} catch (e) {
								if (!book.provider.ignoreErrors) {
									addAppError(
										new Error(
											`Failed to get cover details for ${book.provider.name} - ${getPrimaryTitle(book.titles)}`,
											e as Error
										)
									);
								}
							}
						})
					);

					newBooks = newBooks.filter(
						(book) =>
							!book.provider.ignoreErrors ||
							(book.coverHeight && book.coverHeight > 1 && book.coverWidth && book.coverWidth > 1)
					);

					if (automaticCropSetting.value) this.toggleCropCovers(newBooks, true);

					this.allBooks.push(...newBooks);

					if (this.autoSelectedLangForMulti) {
						const multiLangProviders = this.selectedProviders.filter((p) => p.locale === 'multi');
						if (multiLangProviders.length > 0) {
							const multiLangBooks = newBooks.filter((b) => b.provider.locale === 'multi');
							if (multiLangBooks.length === 0) {
								this.selectedLanguages = new SvelteSet(['none']);
							}
						}
						this.autoSelectedLangForMulti = false;
					}
				} else {
					if (this.autoSelectedLangForMulti) {
						this.selectedLanguages = new SvelteSet(['none']);
						this.autoSelectedLangForMulti = false;
					}
					console.debug('No more books to fetch');
				}
			}
		} catch (e) {
			addAppError(new Error('Failed to fetch books', e as Error));
		}

		this.isFetching = false;
	}

	async fetchAvailableLanguages(): Promise<void> {
		if (!Object.keys(this.allSeriesIds).length && !Object.keys(this.allBookIds).length) return;

		const multiProviders = this.providers.filter((p) => p.locale === 'multi');
		if (multiProviders.length === 0) {
			this.allAvailableLanguages = [];
			return;
		}

		const ids = new SvelteSet(multiProviders.map((p) => p.id));
		const seriesIds = Object.fromEntries(
			Object.entries(this.allSeriesIds).filter(([id]) => ids.has(id))
		);
		const bookIds = Object.fromEntries(
			Object.entries(this.allBookIds).filter(([id]) => ids.has(id))
		);

		try {
			const response = await this.api.getBooks(seriesIds, bookIds, this.sortOrder, 1, {});

			const langs = new SvelteSet<string>();
			for (const provider of multiProviders) {
				for (const book of response.data[provider.id] ?? []) {
					if (book.language) langs.add(book.language);
				}
			}

			this.allAvailableLanguages = Array.from(langs);
		} catch (e) {
			addAppError(new Error('Failed to fetch available languages', e as Error));
		}
	}

	async resetAll(): Promise<void> {
		appState.loading = true;
		this.maxPage = 1;
		this.fetchedPages = [];
		this.allBooks = [];
		this.selectedBooks = [];
		this.allBookPages = [];
		await this.fetchBooks();
		appState.loading = false;
	}

	async changePage(p: number): Promise<void> {
		if (p === this.page) return;

		this.page = p;
		this.incrementPages = false;
		await this.resetAll();
	}

	async incrementPage(): Promise<void> {
		if (!this.isNextPage) return;

		++this.page;
		this.incrementPages = true;
		await this.fetchBooks();
	}

	private get areAllBooksFetched(): boolean {
		if (this.fetchedPages.length === 0) return false;
		for (let p = 1; p <= this.maxPage; p++) {
			if (!this.fetchedPages.includes(p)) return false;
		}
		return true;
	}

	async toggleSortOrder(): Promise<void> {
		if (this.isFetching) return;
		this.sortOrder = this.sortOrder === 'asc' ? 'desc' : 'asc';
		if (this.areAllBooksFetched) return;
		await this.resetAll();
	}

	toggleBook(book: Book, force?: boolean): void {
		const bookIndex = this.selectedBooks.findIndex(
			(b) => b.id === book.id && b.provider.id === book.provider.id
		);

		if ((bookIndex === -1 && force === undefined) || (bookIndex === -1 && force)) {
			this.selectedBooks.push(book);
		} else if (force === undefined || (bookIndex > -1 && !force)) {
			this.selectedBooks.splice(bookIndex, 1);
		}

		this.lastToggledBook = book;
	}

	toggleAllBooks(): void {
		if (this.isAllSelected) this.selectedBooks = [];
		else this.selectedBooks = [...this.filteredBooks];
	}

	shiftSelect(event: MouseEvent, book: Book): void {
		if (event.shiftKey) {
			const lastSelectedBookIndex = this.sortedFilteredBooks.findIndex(
				(b) =>
					b.id === this.lastToggledBook?.id && b.provider.id === this.lastToggledBook?.provider.id
			);
			const bookIndex = this.sortedFilteredBooks.findIndex(
				(b) => b.id === book.id && b.provider.id === book.provider.id
			);
			const isBookSelected = this.selectedBooks.some(
				(b) => b.id === book.id && b.provider.id === book.provider.id
			);

			if (lastSelectedBookIndex === -1) {
				this.toggleBook(book);
			} else if (bookIndex > lastSelectedBookIndex) {
				for (let i = lastSelectedBookIndex; i <= bookIndex; i++) {
					this.toggleBook(this.sortedFilteredBooks[i], !isBookSelected);
				}
			} else if (bookIndex < lastSelectedBookIndex) {
				for (let i = lastSelectedBookIndex; i >= bookIndex; i--) {
					this.toggleBook(this.sortedFilteredBooks[i], !isBookSelected);
				}
			}
		} else {
			this.toggleBook(book);
		}
	}

	toggleCropCovers(books: Book[], crop = true): void {
		for (const book of books) {
			if (!crop) {
				book.cover = book.originalCover ?? book.cover;
				book.thumbnail = book.originalThumbnail ?? book.thumbnail;
				book.coverWidth = book.originalWidth ?? book.coverWidth;
				book.originalCover = undefined;
				book.originalThumbnail = undefined;
				book.originalWidth = undefined;
				book.coverIsCropped = false;
				book.coverQualityScore = this.getCoverQualityScore(book);
				continue;
			}

			if (book.coverIsCropped) continue;
			if (!book.coverHeight || !book.coverWidth) continue;

			const cropAmount = this.calculateCropAmount(book.coverWidth, book.coverHeight);
			if (!cropAmount) continue;

			const absoluteCropAmount = Math.abs(cropAmount);
			const croppedWidth = book.coverWidth - absoluteCropAmount;

			const cropUrl = wsrvApi.getUrl(book.cover, {
				output: cropFormatSetting.value,
				quality: cropQualitySetting.value,
				width: book.coverWidth,
				height: book.coverHeight,
				cw: cropAmount > 0 ? croppedWidth : undefined,
				cx: cropAmount < 0 ? absoluteCropAmount : undefined,
			});

			const thumbnailAbsoluteCropAmount = Math.round(
				absoluteCropAmount * (this.THUMBNAIL_DATA.width / book.coverWidth)
			);
			const thumbnailCroppedWidth = this.THUMBNAIL_DATA.width - thumbnailAbsoluteCropAmount;

			const thumbnailCropUrl = wsrvApi.getUrl(book.cover, {
				...this.THUMBNAIL_DATA,
				cw: cropAmount > 0 ? thumbnailCroppedWidth : undefined,
				cx: cropAmount < 0 ? thumbnailAbsoluteCropAmount : undefined,
			});

			book.originalCover = book.cover;
			book.originalThumbnail = book.thumbnail;
			book.originalWidth = book.coverWidth;
			book.cover = cropUrl.href;
			book.thumbnail = thumbnailCropUrl.href;
			book.coverWidth = croppedWidth;
			book.coverIsCropped = true;
			book.coverQualityScore = this.getCoverQualityScore(book);
		}
	}

	async openCoverImages(books: Book[]): Promise<void> {
		if (appState.loading) return;

		appState.loading = true;

		try {
			const images = await this.api.getCovers(books.map((b) => b.cover));
			const urls: (string | null)[] = [];

			for (const index in books) {
				const image = images[index];

				if (!image) {
					urls.push(null);
					continue;
				}

				const blob = new Blob([new Uint8Array(image)]);
				const url = URL.createObjectURL(blob);

				urls.push(url);
			}

			const totalImages = urls.filter(Boolean).length;
			const widthPercentage = totalImages > 0 ? 100 / totalImages : 100;
			const isSmallDisplay = window.matchMedia('(width <= 64rem)').matches;
			const maxBookWidth = Math.max(1, ...books.values().map((b) => b?.coverWidth || 1));
			const displayWidth = isSmallDisplay
				? window.innerWidth
				: (widthPercentage / 100) * window.innerWidth;
			const maxDisplayWidth = Math.min(maxBookWidth, displayWidth);

			for (const [index, book] of books.entries()) {
				const url = urls[index];

				if (!url) {
					if (!book.provider.ignoreErrors) {
						addAppError(
							new Error(
								`Failed to open cover for ${book.provider.name} - ${getPrimaryTitle(book.titles)}`
							)
						);
					}
					continue;
				}

				const scaleFactor =
					!book.coverWidth || book.coverWidth >= maxDisplayWidth
						? 1
						: maxDisplayWidth / book.coverWidth;

				this.openedImages.push({
					url,
					percentage: widthPercentage,
					provider: book.provider,
					name: getPrimaryTitle(book.titles),
					scaleFactor,
				});
			}
		} catch (e) {
			addAppError(new Error('Failed to open covers', e as Error));
		}

		appState.loading = false;
	}

	async openSelectedCovers(): Promise<void> {
		await this.openCoverImages(this.selectedBooksToCompare);
	}

	closeOpenedImages(): void {
		this.openedImages.forEach((img) => URL.revokeObjectURL(img.url));
		this.openedImages = [];
	}

	async downloadSelectedCovers(): Promise<void> {
		if (this.isDownloading) return;

		this.downloadProgress = 0;

		try {
			const urls = this.selectedBooks.map((b) => b.cover);
			const images = await this.api.getCovers(urls, (p) => (this.downloadProgress = p));
			const imagesToSave: Record<string, Uint8Array<ArrayBufferLike>> = {};

			for (const [index, book] of this.selectedBooks.entries()) {
				const imageBuffer = images[index];

				if (!imageBuffer) {
					if (!book.provider.ignoreErrors) {
						addAppError(
							new Error(
								`Failed to download cover for ${book.provider.name} - ${getPrimaryTitle(book.titles)}`
							)
						);
					}
					continue;
				}

				const imageFileType = await fileTypeFromBuffer(imageBuffer);

				if (!imageFileType || !imageFileType.mime.startsWith('image/')) {
					if (!book.provider.ignoreErrors) {
						addAppError(
							new Error(
								`Cover for ${book.provider.name} - ${getPrimaryTitle(book.titles)} is not an image: ${imageFileType?.mime || 'unknown'}`
							)
						);
					}
					continue;
				}

				const imagePath = this.parseTextVariables(coverPathSetting.value, { book });

				let imageFileName = filterFilename(
					`${imagePath ? imagePath + '/' : ''}${this.parseTextVariables(coverFilenameSetting.value, { book, extension: imageFileType.ext })}`,
					{ isPath: true }
				);

				if (this.knownFilenames[imageFileName] === undefined) {
					this.knownFilenames[imageFileName] = 0;
				} else {
					this.knownFilenames[imageFileName]++;
				}

				const isKnownName =
					this.knownFilenames[imageFileName] && this.knownFilenames[imageFileName] > 0;

				if (isKnownName) {
					const lastDotIndex = imageFileName.lastIndexOf('.');
					if (lastDotIndex > 0) {
						const nameWithoutExt = imageFileName.substring(0, lastDotIndex);
						const ext = imageFileName.substring(lastDotIndex);
						imageFileName = filterFilename(
							`${nameWithoutExt} (${this.knownFilenames[imageFileName]})${ext}`,
							{ isPath: true }
						);
					} else {
						imageFileName = filterFilename(
							`${imageFileName} (${this.knownFilenames[imageFileName]})`,
							{ isPath: true }
						);
					}
				}

				imagesToSave[imageFileName] = imageBuffer;
			}

			const imagesToSaveTotal = Object.keys(imagesToSave).length;

			if (imagesToSaveTotal === 0) throw new Error('No covers to download!');

			const saveZip = async () => {
				const zipped = zipSync(imagesToSave, { level: 0 });
				const zipFilename =
					this.parseTextVariables(zipFilenameSetting.value, { extension: 'zip' }) || 'covers.zip';
				const blob = new Blob([new Uint8Array(zipped)]);

				if (this.fileSystem?.hasFolder) {
					await this.fileSystem.writeFile(zipFilename, blob);
				} else {
					fileSaver.saveAs(blob, zipFilename);
				}
			};

			const zipThresholdNumber = parseInt(zipThreshold.value);
			const saveSeparately = isNaN(zipThresholdNumber) || zipThresholdNumber >= imagesToSaveTotal;

			if (this.fileSystem?.hasFolder) {
				if (saveSeparately) {
					for (const [fullPath, imageBuffer] of Object.entries(imagesToSave)) {
						await this.fileSystem.writeFile(fullPath, new Blob([new Uint8Array(imageBuffer)]));
					}
				} else {
					await saveZip();
				}
			} else {
				if (saveSeparately) {
					for (const [fullPath, imageBuffer] of Object.entries(imagesToSave)) {
						const filename = fullPath.split('/').pop();
						fileSaver.saveAs(new Blob([new Uint8Array(imageBuffer)]), filename || 'cover.jpg');
						await sleep(100);
					}
				} else {
					await saveZip();
				}
			}
		} catch (e) {
			addAppError(new Error('Failed to download covers', e as Error));
		}

		this.knownFilenames = {};
		this.downloadProgress = undefined;
		await this.autoMapSeries();
	}

	async copySelectedLinks(): Promise<void> {
		await this.copyLinksToClipboard(this.sortedSelectedBooks, 'selected-links');
		await this.autoMapSeries();
	}

	async copyCoverLink(book: Book): Promise<void> {
		await this.copyLinksToClipboard([book], `book-${book.provider.id}-${book.id}`);
	}

	private getAllSeries(): { providerId: string; id: string }[] {
		const series: { providerId: string; id: string }[] = [];

		for (const book of this.allBooks) {
			const seriesId = book.seriesId;
			if (!seriesId) continue;

			const key = `${book.provider.id}-${seriesId}`;
			if (!series.some((s) => `${s.providerId}-${s.id}` === key)) {
				series.push({ providerId: book.provider.id, id: seriesId });
			}
		}

		return series;
	}

	private async mapSeriesInternal(series: { providerId: string; id: string }[]): Promise<boolean> {
		if (series.length < 2) return false;

		const result = await this.api.mapSeries(series);

		if (result.errors.length > 0) {
			result.errors.forEach((e) => addAppError(e));
			return false;
		}

		return true;
	}

	async saveSeriesMapping(): Promise<void> {
		this.copyValues.set('series-mapping', await this.mapSeriesInternal(this.getAllSeries()));
	}

	private lastMappedSeriesKey: string | null = null;

	private async autoMapSeries(): Promise<void> {
		if (!autoMapSetting.value) return;
		if (!userState.session || !ALLOWED_EDIT_ROLES.includes(userState.session.role)) return;

		const series = this.getAllSeries();

		if (this.mbId && !series.some((s) => s.providerId === 'mb' && s.id === this.mbId)) {
			series.push({ providerId: 'mb', id: this.mbId });
		}

		const key = series
			.map((s) => `${s.providerId}:${s.id}`)
			.sort()
			.join(',');
		if (key === this.lastMappedSeriesKey) return;
		this.lastMappedSeriesKey = key;

		await this.mapSeriesInternal(series);
	}

	toggleEditMode() {
		this.isEditMode = !this.isEditMode;
	}

	editBook(book: Book, { volumeNumber }: { volumeNumber?: string | null }) {
		if (!this.isEditMode) return;

		const bookCopy = { ...book };

		if (volumeNumber !== undefined && volumeNumber !== book.volume.number) {
			bookCopy.volume = {
				...bookCopy.volume,
				number: volumeNumber,
			};
			bookCopy.volumeName = this.parseVolumeName(bookCopy, {
				forcePrefix: bookCopy.provider.volumePrefix,
			});
			bookCopy.displayText = this.parseTextVariables(bookDisplayTextSetting.value, {
				book: bookCopy,
			});
		}

		const editedBookIndex = this.editedBooks.findIndex(
			(b) => b.id === bookCopy.id && b.provider.id === bookCopy.provider.id
		);
		const isSame = JSON.stringify(book) === JSON.stringify(bookCopy);

		if (editedBookIndex > -1) {
			if (isSame) this.editedBooks.splice(editedBookIndex, 1);
			else this.editedBooks.splice(editedBookIndex, 1, bookCopy);
		} else if (!isSame) {
			this.editedBooks.push(bookCopy);
		}

		return bookCopy;
	}

	clearEdits() {
		this.editedBooks = [];
	}

	cancelEdits() {
		this.clearEdits();
		this.isEditMode = false;
	}

	async applyEdits() {
		if (this.applyingEdits) return;

		this.applyingEdits = true;

		userSettings.load();

		for (const editedBook of this.editedBooks) {
			const bookIndex = this.allBooks.findIndex(
				(b) => b.id === editedBook.id && b.provider.id === editedBook.provider.id
			);

			if (bookIndex > -1) this.allBooks.splice(bookIndex, 1, editedBook);
			else this.allBooks.push(editedBook);
		}

		if (userState.session && editAutoSyncSetting.value) {
			const result = await this.api.editBooks(
				this.editedBooks.map((book) => ({ providerId: book.provider.id, book }))
			);

			for (const error of result.errors) {
				addAppError(error);
			}
		}

		this.clearEdits();
		this.isEditMode = false;
		this.applyingEdits = false;
	}

	async initialize(): Promise<void> {
		this.providers = [];
		this.selectedProviders = [];
		this.allAvailableLanguages = [];
		this.allSeriesIds = {};
		this.allBookIds = {};

		const providerIds = getAllSvelteSearchParams(PROVIDER_PARAM_KEY);
		const hasProviderParam = providerIds.length > 0;
		const providerIdSet = new SvelteSet(providerIds);

		for (const provider of allProviders.updated) {
			const series = getAllSvelteSearchParams(`series(${provider.id})`);
			const books = getAllSvelteSearchParams(`book(${provider.id})`);

			if (!series.length && !books.length) continue;

			this.providers.push(provider);
			if (!hasProviderParam || providerIdSet.has(provider.id)) {
				this.selectedProviders.push(provider);
			}

			sortProviders(this.providers);
			sortProviders(this.selectedProviders);

			if (series.length) this.allSeriesIds[provider.id] = series;
			if (books.length) this.allBookIds[provider.id] = books;
		}

		const localeIds = getAllSvelteSearchParams(PROVIDER_LOCALE_PARAM_KEY).filter(
			(l) => l !== 'none' && l !== 'multi'
		);
		if (localeIds.length > 0) {
			this.selectedLanguages = new SvelteSet(localeIds);
		}

		const countIds = (store: Record<string, string[]>) =>
			Object.values(store).reduce((sum, arr) => sum + arr.length, 0);

		const totalIds = countIds(this.allSeriesIds) + countIds(this.allBookIds);

		if (totalIds > this.MAX_SELECTED_SERIES) {
			addAppError(
				new Error(
					`Too many series selected. Please select up to ${this.MAX_SELECTED_SERIES} series at a time.`
				)
			);
			return;
		}

		if (this.providers.length > 0) {
			await this.fetchSeries();
			await this.fetchAvailableLanguages();
			await this.fetchBooks();
		}
	}
}

export default Downloader;
