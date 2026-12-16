<script lang="ts">
	import { appState } from '../../stores/app.svelte.ts';
	import {
		Check,
		ChevronDown,
		ChevronUp,
		Crop,
		Download,
		EllipsisVertical,
		Expand,
		ExternalLink,
		Link2,
		Pencil,
		Shrink,
		SquareCheckBig,
		SquareDashed,
		SquareSplitHorizontal,
		SquareSplitVertical,
		Star,
		X,
	} from '@lucide/svelte';
	import {
		addKeyboardShortcut,
		getSvelteSearchParam,
		removeSvelteSearchParam,
		setSvelteSearchParam,
		unfocusAndExecute,
	} from '../../utils';
	import { setPageMeta, SITE_NAME } from '../../utils/meta.ts';
	import { ImageViewer } from 'svelte-image-viewer';
	import Image from '../ui/Image.svelte';
	import ProviderLabel from '../domain/ProviderLabel.svelte';
	import ProviderSelector from '../domain/ProviderSelector.svelte';
	import { deriveAvailableLanguages } from '../../stores/providers.svelte.ts';
	import { SvelteSet } from 'svelte/reactivity';
	import {
		automaticQualityPickerSetting,
		bookSortOrderSetting,
		fileSystemFolderSetting,
		matureContentSetting,
		autoMapSetting,
	} from '../../stores/settings.svelte.ts';
	import { ALLOWED_EDIT_ROLES } from '../../config/constants.ts';
	import userState from '../../stores/user.svelte.ts';
	import DynamicIcon from '../ui/DynamicIcon.svelte';
	import Pagination from '../ui/Pagination.svelte';
	import { onMount } from 'svelte';
	import Downloader from '../../stores/downloader.svelte.ts';
	import { FileSystem } from '../../stores/filesystem.svelte.ts';
	import { downloadLocation } from '../../config/locations.ts';
	import Tooltip from '../ui/Tooltip.svelte';
	import WsrvApi from '../../api/wsrv';
	import { getPrimaryTitle, primaryLinkUrl } from '../../api/bbc.ts';

	const downloader = new Downloader();
	const fs = new FileSystem();

	// eslint-disable-next-line svelte/no-unnecessary-state-wrap
	let selectedLocales = $state<SvelteSet<string>>(new SvelteSet<string>());

	$effect(() => {
		downloader.selectedLanguages = new SvelteSet([...selectedLocales]);
	});

	let availableLanguages = $derived(
		deriveAvailableLanguages(downloader.providers, () => downloader.allAvailableLanguages)
	);

	let metaTitle = $derived(
		downloader.allSeries.length > 0
			? getPrimaryTitle(downloader.allSeries[0].titles) +
					(downloader.allSeries.length > 1 ? ` +${downloader.allSeries.length - 1}` : '')
			: ''
	);
	let metaDescription = $derived(
		metaTitle ? `Download high-resolution covers for ${metaTitle} on ${SITE_NAME}.` : ''
	);

	$effect(() => {
		setPageMeta({ title: metaTitle || undefined, description: metaDescription || undefined });
	});

	const imageApi = new WsrvApi();

	function updateLocationStorage() {
		if (downloadLocation.storageKey)
			localStorage.setItem(downloadLocation.storageKey, window.location.href);
	}

	onMount(async () => {
		appState.loading = true;

		if (fileSystemFolderSetting.value) {
			await fs.restore();
			if (fs.hasFolder) downloader.fileSystem = fs;
		}

		const automaticQualityParam = getSvelteSearchParam('automatic');
		if (automaticQualityParam)
			downloader.automaticCoverQualityEnabled = automaticQualityParam === 'true';
		else downloader.automaticCoverQualityEnabled = automaticQualityPickerSetting.value;

		const sortOrderParam = getSvelteSearchParam('sort');
		if (sortOrderParam) downloader.sortOrder = sortOrderParam === 'asc' ? 'asc' : 'desc';
		else downloader.sortOrder = bookSortOrderSetting.value;

		downloader.page = parseInt(getSvelteSearchParam('page') || '1');
		downloader.incrementPages = getSvelteSearchParam('increment') === 'true';
		downloader.selectedBookPage = parseInt(getSvelteSearchParam('bookPage') || '0');

		if (autoMapSetting.value) {
			downloader.mbId = getSvelteSearchParam('mb_id');
			removeSvelteSearchParam('mb_id');
		}

		await downloader.initialize();

		if (matureContentSetting.value === 'hide' && downloader.allSeries.some((s) => s.isMature)) {
			if (!confirm('Mature content is disabled. Continue?')) {
				window.location.href = '/';
				return;
			}
		}

		appState.loading = false;
	});

	$effect(() => {
		const removeShortcuts = [
			addKeyboardShortcut(['ShiftLeft', 'KeyA'], () => downloader.toggleAllBooks()),
			addKeyboardShortcut(['ShiftRight', 'KeyA'], () => downloader.toggleAllBooks()),
			addKeyboardShortcut(['Escape'], () => {
				if (downloader.openedImages.length > 0) downloader.closeOpenedImages();
			}),
		];

		return () => {
			removeShortcuts.forEach((remove) => remove());
		};
	});

	$effect(() => {
		setSvelteSearchParam('automatic', downloader.automaticCoverQualityEnabled.toString());
		setSvelteSearchParam('sort', downloader.sortOrder);
		setSvelteSearchParam('page', downloader.page.toString());
		setSvelteSearchParam('increment', downloader.incrementPages.toString());
		setSvelteSearchParam('bookPage', downloader.selectedBookPage.toString());
		updateLocationStorage();
	});
</script>

{#if downloader.openedImages.length > 0}
	<div>
		<button
			onclick={() => downloader.closeOpenedImages()}
			class="btn btn-circle btn-neutral fixed top-4 right-4 z-50"
		>
			<Shrink class="size-6" />
		</button>

		{#each downloader.openedImages as image, index (index)}
			{@const imagePercentageSum =
				index === 0
					? 0
					: downloader.openedImages.slice(0, index).reduce((acc, img) => acc + img.percentage, 0)}
			{@const leftOffset = imagePercentageSum}
			{@const topOffset = imagePercentageSum}

			<div
				class="bg-base-100 opened-image-panel fixed z-40 h-full select-none"
				style="
          --img-percentage: {image.percentage}%;
          --left-offset: {leftOffset}%;
          --top-offset: {topOffset}%;
          width: var(--img-percentage);
          height: 100%;
          left: var(--left-offset);
          top: 0;
        "
			>
				<ImageViewer
					alt="Cover image for {image.provider.name} - {image.name}"
					src={image.url}
					smoothing={downloader.openedImageData.smoothing}
					bind:targetOffsetX={downloader.openedImageData.targetOffsetX}
					bind:targetOffsetY={downloader.openedImageData.targetOffsetY}
					bind:targetScale={
						() => downloader.openedImageData.targetScale * image.scaleFactor,
						(v) => (downloader.openedImageData.targetScale = v / image.scaleFactor)
					}
					bind:minScale={downloader.openedImageData.minScale}
					bind:maxScale={downloader.openedImageData.maxScale}
				/>

				<div class="absolute bottom-2 left-2 lg:bottom-4 lg:left-4">
					<ProviderLabel
						provider={image.provider}
						class="bg-neutral/80 line-clamp-1 w-fit rounded-md p-1 text-xs lg:text-sm"
					/>
				</div>
			</div>
		{/each}
	</div>
{/if}

{#if downloader.isDownloading}
	<div class="flex size-full items-center justify-center">
		<div
			class="radial-progress text-primary-content border-primary from-accent via-primary to-secondary border-4 bg-linear-to-br text-center text-xl font-bold"
			style="--value:{downloader.downloadProgressPercentage}; --size:12rem; --thickness: 1rem;"
			aria-valuenow={downloader.downloadProgressPercentage}
			role="progressbar"
		>
			<p class="text-xl">Downloading</p>
			<p class="text-2xl">{downloader.downloadProgressPercentage}%</p>
		</div>
	</div>
{:else}
	<div class="relative flex size-full flex-col items-center">
		<div
			class="bg-base-200 flex w-full max-w-full flex-col items-center justify-start gap-4 p-4 sm:flex-row"
		>
			{#if downloader.providers.length > 1}
				<ProviderSelector
					providers={downloader.providers}
					bind:selected={downloader.selectedProviders}
					bind:selectedLocales
					languages={availableLanguages}
					onchange={async () => {
						await downloader.resetAll();
						updateLocationStorage();
					}}
				/>
			{/if}

			{#if downloader.canChangeBookPage}
				<select
					bind:value={downloader.selectedBookPage}
					onchange={() => downloader.resetAll()}
					class="select select-primary w-fit min-w-32"
				>
					{#each downloader.maxBookPageArray as p (p)}
						<option value={p}>Preview Page {p}</option>
					{/each}
				</select>
			{/if}

			{#if downloader.sortedFilteredBooks.length > 0 && downloader.canBeAutomaticallyPicked}
				<label class="label text-base-content">
					<input
						bind:checked={downloader.automaticCoverQualityEnabled}
						onchange={() => (downloader.selectedBooks = [])}
						type="checkbox"
						class="checkbox checkbox-primary"
					/>
					Automatically choose best quality
				</label>
			{/if}
		</div>

		{#if downloader.sortedFilteredBooks.length > 0}
			<Pagination
				page={downloader.page}
				minPage={1}
				maxPage={downloader.maxPage}
				onchange={(p) => downloader.changePage(p)}
			/>

			<div class="flex flex-row flex-wrap justify-center gap-4">
				{#each downloader.sortedFilteredBooks as book (book.provider.id + '-' + book.id)}
					{@const isSelected = downloader.selectedBooks.some(
						(b) => b.id === book.id && b.provider.id === book.provider.id
					)}
					{@const bookSeries = downloader.getBookSeries(book)}

					<div
						class="card bg-base-100 group content-visibility-auto focus-within:outline-primary relative w-36 shrink-0 shadow-sm focus-within:outline-1 sm:w-42"
						class:bg-primary={isSelected}
						class:text-primary-content={isSelected}
						class:outline-primary={isSelected}
						class:outline-1={isSelected}
						class:hover:bg-base-300={!isSelected}
					>
						<button
							onclick={(e) => downloader.shiftSelect(e, book)}
							class="absolute top-0 left-0 z-10 size-full cursor-pointer"
							aria-label="Select {getPrimaryTitle(book.titles)} book"
						></button>

						<div class="z-20 flex flex-row justify-between px-2 py-1">
							<Tooltip position="top" tip="Quality Score">
								<div class="flex flex-row items-center gap-0.5 text-sm font-semibold">
									{#if book.coverQualityScore}
										{book.coverQualityScore}
										<Star class="size-3 fill-current" />
									{/if}
								</div>
							</Tooltip>

							<Tooltip
								position="top"
								tip={book.coverIsCropped ? 'Cropped Dimensions' : 'Dimensions'}
							>
								<div class="flex flex-row items-center gap-0.5 text-sm font-semibold">
									{#if book.coverIsCropped}
										<Crop class="size-3.5" />
									{/if}

									{#if book.coverHeight && book.coverWidth}
										{book.coverWidth}x{book.coverHeight}
									{/if}
								</div>
							</Tooltip>
						</div>

						<div class="relative h-50 overflow-hidden sm:h-58">
							<div
								class="absolute top-0 right-0 z-20 m-1 flex flex-row gap-1 opacity-80 group-hover:opacity-100 group-focus:opacity-100 sm:opacity-0"
							>
								<Tooltip position="top" tip="Open Cover">
									<button
										tabindex="-1"
										onclick={() => downloader.openCoverImages([book])}
										class="btn btn-circle btn-neutral btn-sm shadow-sm"
									>
										<Expand class="size-3" />
									</button>
								</Tooltip>

								<Tooltip position="top" tip="Copy Link">
									<button
										tabindex="-1"
										onclick={() => downloader.copyCoverLink(book)}
										class="btn btn-circle btn-neutral btn-sm shadow-sm"
									>
										<DynamicIcon
											bind:value={
												() =>
													downloader.copyValues.get(`book-${book.provider.id}-${book.id}`) || null,
												(v) =>
													downloader.copyValues.set(
														`book-${book.provider.id}-${book.id}`,
														v || null
													)
											}
											class="size-3"
										/>
									</button>
								</Tooltip>

								<Tooltip position="top" tip="Open Product Page">
									<a
										tabindex="-1"
										href={primaryLinkUrl(book.links) ?? '#'}
										class="btn btn-circle btn-neutral btn-sm shadow-sm"
										target="_blank"
									>
										<ExternalLink class="size-3" />
									</a>
								</Tooltip>
							</div>

							<div class="absolute bottom-0 left-0 z-20 m-1 flex flex-row gap-1 opacity-80">
								{#if downloader.automaticCoverQualityEnabled && (downloader.booksByVolumeCounts.get(book.volumeName) ?? 0) > 1}
									<Tooltip
										position="top"
										tip="{downloader.booksByVolumeCounts.get(book.volumeName)} Covers Compared"
									>
										<span class="badge badge-soft badge-sm sm:badge-md">
											{downloader.booksByVolumeCounts.get(book.volumeName)}x
										</span>
									</Tooltip>
								{/if}
							</div>

							<figure class="z-0 size-full">
								<Image
									src={imageApi.getUrl(book.thumbnail, { width: 320, output: 'webp' }).href}
									alt="{getPrimaryTitle(book.titles)} book cover"
									class="w-full {bookSeries?.isMature &&
									matureContentSetting.value === 'blur' &&
									!isSelected
										? 'blur-lg'
										: ''}"
									loading="lazy"
								/>
							</figure>
						</div>

						<div class="card-body items-center justify-between gap-1 p-1 text-center">
							<div class="card-title z-20 line-clamp-2 grow text-sm">
								{#if downloader.isEditMode}
									<Tooltip position="top" tip={getPrimaryTitle(book.titles)}>
										<input
											type="text"
											placeholder="Volume Number"
											class="input text-base-content"
											value={book.volume.number}
											oninput={(e) =>
												downloader.editBook(book, { volumeNumber: e.currentTarget.value || null })}
										/>
									</Tooltip>
								{:else}
									<Tooltip position="top" tip={book.displayText}>
										<h3>{book.displayText}</h3>
									</Tooltip>
								{/if}
							</div>

							<ProviderLabel
								provider={book.provider}
								class="z-0 grow-0"
								textClass={isSelected ? 'text-primary-content!' : ''}
							/>
						</div>
					</div>
				{/each}
			</div>

			{#if downloader.isFetching}
				<div class="p-4">
					<span class="loading loading-dots loading-xl w-12"></span>
				</div>
			{:else if downloader.isNextPage}
				<button
					onclick={() => downloader.incrementPage()}
					class="btn btn-secondary btn-dash btn-lg mt-4"
				>
					Load More
				</button>
			{/if}

			<Pagination
				page={downloader.page}
				minPage={1}
				maxPage={downloader.maxPage}
				onchange={(p) => downloader.changePage(p)}
			/>

			<div class="grow"></div>
			<div
				class="sticky bottom-4 left-0 flex w-full flex-row items-center justify-center gap-2 pt-4 sm:gap-4"
			>
				{#if downloader.isEditMode}
					{#if userState.session && ALLOWED_EDIT_ROLES.includes(userState.session.role)}
						<div class="dropdown dropdown-top sm:hidden">
							<div tabindex="0" role="button" class="btn btn-lg btn-circle btn-soft sm:hidden">
								<EllipsisVertical class="size-6" />
							</div>

							<ul
								tabindex="-1"
								class="dropdown-content menu bg-base-100 rounded-box z-50 w-52 p-2 shadow-sm sm:hidden"
							>
								<li>
									<button
										onclick={() => unfocusAndExecute(() => downloader.saveSeriesMapping())}
										class="disabled:opacity-50"
									>
										<DynamicIcon
											icon={Link2}
											bind:value={
												() => downloader.copyValues.get('series-mapping') || null,
												(v) => downloader.copyValues.set('series-mapping', v || null)
											}
											class="size-6"
										/>
										Map All Series
									</button>
								</li>
							</ul>
						</div>
					{/if}

					<button
						onclick={() => downloader.cancelEdits()}
						class="btn btn-lg btn-soft shadow-lg"
						disabled={downloader.applyingEdits}
					>
						<X class="size-6" />
						Cancel
					</button>

					{#if userState.session && ALLOWED_EDIT_ROLES.includes(userState.session.role)}
						<button
							onclick={() => downloader.saveSeriesMapping()}
							class="btn btn-lg btn-soft hidden shadow-lg sm:inline-flex"
						>
							<DynamicIcon
								icon={Link2}
								bind:value={
									() => downloader.copyValues.get('series-mapping') || null,
									(v) => downloader.copyValues.set('series-mapping', v || null)
								}
								class="size-6"
							/>
							Map All Series
						</button>
					{/if}

					<div class="indicator">
						{#if downloader.editedBooks.length > 1}
							<span class="indicator-item badge badge-primary badge-soft font-semibold">
								{downloader.editedBooks.length}
							</span>
						{/if}
						<div>
							<button
								onclick={() => downloader.applyEdits()}
								class="btn btn-lg btn-primary shadow-lg"
								disabled={!(downloader.editedBooks.length > 0)}
							>
								{#if downloader.applyingEdits}
									<span class="loading loading-spinner loading-sm"></span>
								{:else}
									<Check class="size-6" />
								{/if}
								Apply
							</button>
						</div>
					</div>
				{:else}
					<div class="dropdown dropdown-top xl:hidden">
						<div tabindex="0" role="button" class="btn btn-lg btn-circle btn-soft xl:hidden">
							<EllipsisVertical class="size-6" />
						</div>

						<ul
							tabindex="-1"
							class="dropdown-content menu bg-base-100 rounded-box z-50 w-52 p-2 shadow-sm"
						>
							<li>
								<button
									onclick={() => unfocusAndExecute(() => downloader.toggleEditMode())}
									class="disabled:opacity-50 xl:hidden"
								>
									<Pencil class="size-4" />
									Edit
								</button>
							</li>

							<li>
								<button
									onclick={() => unfocusAndExecute(() => downloader.toggleSortOrder())}
									class="disabled:opacity-50 xl:hidden"
								>
									{#if downloader.sortOrder === 'asc'}
										<ChevronUp class="size-4" />
										Ascending
									{:else}
										<ChevronDown class="size-4" />
										Descending
									{/if}
								</button>
							</li>

							<li>
								<button
									onclick={() => unfocusAndExecute(() => downloader.toggleAllBooks())}
									class="disabled:opacity-50 lg:hidden"
								>
									{#if downloader.isAllSelected}
										<SquareCheckBig class="size-4" />
										Deselect All
									{:else}
										<SquareDashed class="size-4" />
										Select All
									{/if}
								</button>
							</li>

							{#if downloader.croppingAvailable}
								<li>
									<button
										onclick={() =>
											unfocusAndExecute(() =>
												downloader.toggleCropCovers(downloader.selectedBooks, downloader.shouldCrop)
											)}
										class="disabled:opacity-50 md:hidden"
										disabled={!downloader.isSomeSelected}
									>
										<Crop class="size-4" />
										{#if downloader.shouldCrop}
											Crop
										{:else}
											Uncrop
										{/if}
									</button>
								</li>
							{/if}

							<li>
								<button
									onclick={() => unfocusAndExecute(() => downloader.openSelectedCovers())}
									class="disabled:opacity-50 sm:hidden"
									disabled={!downloader.isSomeSelected}
								>
									{#if downloader.selectedBooksToCompare.length > 1}
										<SquareSplitVertical class="size-4" />
										Compare ({downloader.selectedBooksToCompare
											.length}/{downloader.maxCompareBooks})
									{:else}
										<Expand class="size-4" />
										Open
									{/if}
								</button>
							</li>

							<li>
								<button
									onclick={() => unfocusAndExecute(() => downloader.copySelectedLinks())}
									class="disabled:opacity-50 sm:hidden"
									disabled={!downloader.isSomeSelected}
								>
									<DynamicIcon
										bind:value={
											() => downloader.copyValues.get('selected-links') || null,
											(v) => downloader.copyValues.set('selected-links', v || null)
										}
										class="size-4"
									/>
									Copy Links
								</button>
							</li>
						</ul>
					</div>

					<button
						onclick={() => downloader.toggleEditMode()}
						class="btn btn-lg btn-soft hidden shadow-lg xl:inline-flex"
					>
						<Pencil class="size-6" />
						<span>Edit</span>
					</button>

					<button
						onclick={() => downloader.toggleSortOrder()}
						class="btn btn-lg btn-soft hidden w-44 shadow-lg xl:inline-flex"
					>
						{#if downloader.sortOrder === 'asc'}
							<ChevronUp class="size-6" />
							<span class="w-full">Ascending</span>
						{:else}
							<ChevronDown class="size-6" />
							<span class="w-full">Descending</span>
						{/if}
					</button>

					<button
						onclick={() => downloader.toggleAllBooks()}
						class="btn btn-lg btn-soft hidden w-44 shadow-lg lg:inline-flex"
					>
						{#if downloader.isAllSelected}
							<SquareCheckBig class="text-primary size-6" />
							<span class="w-full">Deselect All</span>
						{:else}
							<SquareDashed class="size-6" />
							<span class="w-full">Select All</span>
						{/if}
					</button>

					{#if downloader.croppingAvailable}
						<button
							onclick={() =>
								downloader.toggleCropCovers(downloader.selectedBooks, downloader.shouldCrop)}
							class="btn btn-lg btn-soft hidden w-36 shadow-lg md:inline-flex"
							disabled={!downloader.selectedCanBeCropped}
						>
							<Crop class="size-6" />
							{#if downloader.shouldCrop}
								<span class="w-full">Crop</span>
							{:else}
								<span class="w-full">Uncrop</span>
							{/if}
						</button>
					{/if}

					<div class="indicator hidden sm:inline-flex">
						{#if downloader.selectedBooksToCompare.length > 1}
							<span
								class="indicator-item badge badge-soft badge-sm font-semibold"
								class:badge-warning={downloader.selectedBooksToCompare.length >=
									downloader.maxCompareBooks}
							>
								{downloader.selectedBooksToCompare.length}/{downloader.maxCompareBooks}
							</span>
						{/if}
						<div>
							<button
								onclick={() => downloader.openSelectedCovers()}
								class="btn btn-lg btn-soft w-36 shadow-lg"
								disabled={!downloader.isSomeSelected}
							>
								{#if downloader.selectedBooksToCompare.length > 1}
									<SquareSplitHorizontal class="size-6" />
									Compare
								{:else}
									<Expand class="size-6" />
									Open
								{/if}
							</button>
						</div>
					</div>

					<button
						onclick={() => downloader.copySelectedLinks()}
						class="btn btn-lg btn-soft hidden shadow-lg sm:inline-flex"
						disabled={!downloader.isSomeSelected}
					>
						<DynamicIcon
							bind:value={
								() => downloader.copyValues.get('selected-links') || null,
								(v) => downloader.copyValues.set('selected-links', v || null)
							}
							class="size-6"
						/>
						Copy Links
					</button>

					<div class="indicator">
						{#if downloader.selectedBooks.length > 1}
							<span class="indicator-item badge badge-primary badge-soft font-semibold">
								{downloader.selectedBooks.length}
							</span>
						{/if}
						<div>
							<button
								onclick={() => downloader.downloadSelectedCovers()}
								class="btn btn-lg btn-primary shadow-lg"
								disabled={!downloader.isSomeSelected}
							>
								<Download class="size-6" />
								Download
							</button>
						</div>
					</div>
				{/if}
			</div>
		{:else if !downloader.isFetching}
			<p class="w-full text-center text-lg font-semibold">No covers found</p>
		{:else}
			<div class="flex size-full items-center justify-center">
				<span class="loading loading-spinner loading-xl size-24"></span>
			</div>
		{/if}
	</div>
{/if}

<style>
	@media (width <= 64rem) {
		.opened-image-panel {
			width: 100% !important;
			height: var(--img-percentage) !important;
			left: 0 !important;
			top: var(--top-offset) !important;
		}
	}
</style>
