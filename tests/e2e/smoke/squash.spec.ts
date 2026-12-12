import { test, expect, type Page } from '@playwright/test';
import {
	fixture,
	serveStaleHtml,
	expectHydrated,
	expectAccessible,
	expectDropZoneOpensPicker,
} from './fixtures';

test.beforeEach(async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem('squash-onboarding-seen', 'true'));
});

// Headless Chromium ships no H.264 encoder, so encode to WebM (VP9).
const useWebm = (page: Page) => page.getByRole('button', { name: 'WebM', exact: true }).click();

test('compress with a target size reports it fit', async ({ page }) => {
	await page.goto('compress-video-for-discord');
	await page.waitForLoadState('networkidle'); // let the app hydrate before handing it files
	await page.locator('input[type="file"]').first().setInputFiles(fixture('sample.mp4'));
	await expect(page.getByText('sample.mp4').first()).toBeVisible();
	await useWebm(page);
	await page
		.getByRole('button', { name: /^compress/i })
		.first()
		.click();
	await expect(page.getByText(/✓ Under/)).toBeVisible();
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('button', { name: 'Download', exact: true }).click(),
	]);
	expect(download.suggestedFilename()).toBe('sample-compressed.webm');
	expect(await download.failure()).toBeNull();
	const [shortcutDownload] = await Promise.all([
		page.waitForEvent('download'),
		page.keyboard.press('ControlOrMeta+Shift+D'),
	]);
	expect(shortcutDownload.suggestedFilename()).toBe(download.suggestedFilename());
});

test('the mobile batch download offers a ZIP for two completed videos', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('./');
	await page.waitForLoadState('networkidle');
	await page.locator('input[type="file"]').first().setInputFiles(fixture('sample.mp4'));
	await expect(page.getByText('sample.mp4').first()).toBeVisible();
	await page.locator('input[type="file"]').first().setInputFiles(fixture('sample.mp4'));
	await expect(page.getByText('sample.mp4', { exact: true })).toHaveCount(2);
	await useWebm(page);
	await page.getByRole('button', { name: 'Compress (2)', exact: true }).click();
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('button', { name: 'Download ZIP', exact: true }).click(),
	]);
	expect(download.suggestedFilename()).toMatch(/^squash-videos-\d+\.zip$/);
	expect(await download.failure()).toBeNull();
	await expect(page.getByText('Downloaded 2 videos as ZIP')).toBeVisible();
});

test('cancel mid-encode returns the video to pending', async ({ page }) => {
	await page.goto('./');
	await page.waitForLoadState('networkidle'); // let the app hydrate before handing it files
	await page.locator('input[type="file"]').first().setInputFiles(fixture('long.mp4'));
	await useWebm(page);
	await page
		.getByRole('button', { name: /^compress/i })
		.first()
		.click();
	await page.getByRole('button', { name: /^Cancel compression of/ }).click();
	await expect(page.getByRole('button', { name: /^Cancel compression of/ })).toHaveCount(0);
	await expect(page.getByText(/✓ Under/)).toHaveCount(0);
	await expect(page.getByRole('button', { name: /^compress/i }).first()).toBeVisible();
});

test('can choose WebM before compression when the MP4 encoder is unavailable', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.addInitScript(() => {
		const isConfigSupported = VideoEncoder.isConfigSupported.bind(VideoEncoder);
		VideoEncoder.isConfigSupported = (config) =>
			/^avc[13]\./i.test(config.codec)
				? Promise.resolve({ supported: false, config })
				: isConfigSupported(config);
	});
	await page.goto('./');
	await page.waitForLoadState('networkidle');
	await page.locator('input[type="file"]').first().setInputFiles(fixture('sample.mp4'));
	const formats = page.getByRole('group', { name: 'Output format' });
	const compress = page.getByRole('button', { name: 'Compress (1)', exact: true });
	const message = page.getByText(
		'This browser can’t create MP4 videos. Choose WebM to compress here.'
	);
	await expect(formats.getByRole('button', { name: /^MP4/ })).toBeDisabled();
	await expect(message).toBeVisible();
	await expect(compress).toBeDisabled();
	const webm = formats.getByRole('button', { name: 'WebM', exact: true });
	await webm.click();
	await expect(webm).toHaveAttribute('aria-pressed', 'true');
	await expect(message).toHaveCount(0);
	await expect(compress).toBeEnabled();
	await compress.click();
	const downloadEvent = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Download video', exact: true }).click();
	const download = await downloadEvent;
	expect(download.suggestedFilename()).toBe('sample-compressed.webm');
	expect(await download.failure()).toBeNull();
});

async function simulateOutputLimit(page: Page) {
	await page.addInitScript(() => {
		const set = Uint8Array.prototype.set;
		Uint8Array.prototype.set = function (source, offset) {
			// Fail only writes to Mediabunny's resizable output buffer while the limit is simulated.
			if (
				sessionStorage.getItem('simulate-output-limit') &&
				this.buffer instanceof ArrayBuffer &&
				'maxByteLength' in this.buffer &&
				this.buffer.maxByteLength === 2 ** 32
			) {
				throw new Error('ArrayBuffer exceeded maximum size of 4294967296 bytes.');
			}
			return set.call(this, source, offset);
		};
	});
}

test('can retry with a target size after the output hits the buffer limit', async ({ page }) => {
	await simulateOutputLimit(page);
	await page.goto('./');
	await page.waitForLoadState('networkidle');
	await page.locator('input[type="file"]').first().setInputFiles(fixture('sample.mp4'));
	await useWebm(page);
	await page.evaluate(() => sessionStorage.setItem('simulate-output-limit', '1'));
	await page.getByRole('button', { name: 'Compress (1)', exact: true }).click();
	await expect(page.getByText(/The output exceeded your browser’s export limit/)).toBeVisible();
	await expect(page.getByText('sample.mp4', { exact: true })).toBeVisible();

	await page.evaluate(() => sessionStorage.removeItem('simulate-output-limit'));
	await page.getByRole('button', { name: 'Select...', exact: true }).click();
	await page.getByPlaceholder('Custom MB').fill('1');
	await page.getByRole('button', { name: 'Set', exact: true }).click();
	await page.getByRole('button', { name: 'Retry', exact: true }).click();
	await expect(page.getByText(/✓ Under 1 MB/)).toBeVisible();
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('button', { name: 'Download video', exact: true }).click(),
	]);
	expect(download.suggestedFilename()).toBe('sample-compressed.webm');
	expect(await download.failure()).toBeNull();
});

test('can shorten a fast cut after it hits the output buffer limit', async ({ page }) => {
	await simulateOutputLimit(page);
	await page.goto('./');
	await page.waitForLoadState('networkidle');
	await page.locator('input[type="file"]').first().setInputFiles(fixture('sample.mp4'));
	await useWebm(page);
	await page.getByRole('button', { name: 'Trim', exact: true }).click();
	const trimEnd = page.getByRole('slider', { name: 'Trim end' });
	await trimEnd.press('Shift+ArrowLeft');
	await page.getByRole('checkbox', { name: /Fast cut/ }).check();
	await page.evaluate(() => sessionStorage.setItem('simulate-output-limit', '1'));
	await page.getByRole('button', { name: 'Compress (1)', exact: true }).click();
	await expect(page.getByText(/This cut exceeded your browser’s export limit/)).toBeVisible();
	await expect(trimEnd).toBeVisible();
	const previousEnd = Number(await trimEnd.getAttribute('aria-valuenow'));
	await trimEnd.press('Shift+ArrowLeft');
	await expect
		.poll(async () => Number(await trimEnd.getAttribute('aria-valuenow')))
		.toBeLessThan(previousEnd);
	await page.evaluate(() => sessionStorage.removeItem('simulate-output-limit'));
	await page.getByRole('button', { name: 'Retry', exact: true }).click();
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('button', { name: 'Download video', exact: true }).click(),
	]);
	expect(download.suggestedFilename()).toBe('sample-compressed.mp4');
	expect(await download.failure()).toBeNull();
});

test('dropping an .avi shows the rejection toast and adds no card', async ({ page }) => {
	await page.goto('./');
	await page.waitForLoadState('networkidle'); // let the app hydrate before handing it files
	await page.locator('input[type="file"]').first().setInputFiles(fixture('sample.avi'));
	await expect(page.getByText(/AVI file, which browsers can’t decode/)).toBeVisible();
	// No card was added: the empty-state hero is still showing.
	await expect(page.getByRole('heading', { name: /Compress videos/ })).toBeVisible();
});

test('recovers with one reload when the page was cached from before a deploy', async ({ page }) => {
	const stale = await serveStaleHtml(page, 1);
	await page.goto('./');
	await expect.poll(() => stale.navigations(), { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
	await expectHydrated(page);
	// The recovery came from our reload guard, not from anything incidental
	const guard = await page.evaluate(() => sessionStorage.getItem('neutron-stale-reload'));
	expect(guard).not.toBeNull();
});

test('does not reload in a loop when the page stays stale', async ({ page }) => {
	const stale = await serveStaleHtml(page, Infinity);
	await page.goto('./');
	await page.waitForTimeout(4000); // long enough for a loop to show itself
	expect(stale.navigations()).toBe(2); // the stale load plus exactly one reload
});

test.describe('with a French browser', () => {
	test.use({ locale: 'fr-FR' });

	test('keeps <html lang="en"> because the interface is English', async ({ page }) => {
		await page.goto('./');
		await page.waitForLoadState('networkidle');
		await expect(page.locator('html')).toHaveAttribute('lang', 'en');
	});
});

test('home page is accessible and its drop zone opens the file picker', async ({ page }) => {
	// Skip the first-visit welcome modal, which would sit on top of the drop zone
	await page.addInitScript(() => localStorage.setItem('squash-onboarding-seen', 'true'));
	await page.goto('./');
	await expectDropZoneOpensPicker(page);
	await expectAccessible(page, 3);

	// Once a video is added the drop zone becomes the compact one — it must still work
	await page.locator('input[type="file"]').first().setInputFiles(fixture('sample.mp4'));
	await expect(page.getByText('sample.mp4').first()).toBeVisible();
	await expectDropZoneOpensPicker(page);
});

test('audio and size-target pages are accessible', async ({ page }) => {
	await page.goto('video-to-mp3');
	await expectAccessible(page, 2);
	await page.goto('compress-video-for-discord');
	await expectAccessible(page, 3);
});

test('a ProRes file gets a plain-language error instead of an encoder message', async ({
	page,
}) => {
	// No browser's WebCodecs decodes ProRes, so mediabunny used to refuse with "discarded tracks".
	await page.addInitScript(() => {
		localStorage.setItem('squash-onboarding-seen', 'true');
		// WebM, because Playwright's Chromium has no H.264 encoder and would fail on that first
		localStorage.setItem(
			'squash-settings-v2',
			JSON.stringify({
				quality: 'web',
				outputFormat: 'webm',
				resolution: 'original',
				maxFrameRate: 0,
				audioBitrate: '128k',
				audioCodec: 'aac',
				stripMetadata: false,
			})
		);
	});
	await page.goto('./');
	await page.locator('input[type="file"]').first().setInputFiles(fixture('sample-prores.mov'));
	await expect(page.getByText('sample-prores.mov').first()).toBeVisible();
	await page
		.getByRole('button', { name: /^\s*Compress/ })
		.first()
		.click();
	await expect(page.getByText(/ProRes.*can’t decode/)).toBeVisible({ timeout: 30_000 });
	await expect(page.getByText(/discarded|isValid/)).toHaveCount(0);
	// Retrying a file the browser can't decode would fail the same way
	await expect(page.getByRole('button', { name: /Retry/ })).toHaveCount(0);
});

test('quality is one slider with plain-language levels, and the target size takes over', async ({
	page,
}) => {
	await page.addInitScript(() => localStorage.setItem('squash-onboarding-seen', 'true'));
	await page.goto('./');
	await page.locator('input[type="file"]').first().setInputFiles(fixture('sample.mp4'));
	const slider = page.getByRole('slider', { name: 'Quality' });
	await expect(slider).toBeVisible();

	await slider.fill('2');
	await expect(page.getByText('Balanced', { exact: true }).first()).toBeVisible();
	await slider.fill('0');
	await expect(page.getByText('Smallest file, visible softness')).toBeVisible();

	// Resolution sits next to it, not behind Advanced
	await expect(page.getByLabel('Resolution')).toBeVisible();

	// Choosing a target size hands control to it
	await page
		.getByRole('button', { name: /Select/ })
		.first()
		.click();
	await page.getByRole('button', { name: /Discord/ }).click();
	await expect(slider).toBeDisabled();
	await expect(page.getByText('Using the target size')).toBeVisible();
});
