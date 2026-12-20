import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import {
	fixture,
	serveStaleHtml,
	expectHydrated,
	expectAccessible,
	expectDropZoneOpensPicker,
} from './fixtures';

test('adding an image compresses it and offers a download', async ({ page }) => {
	await page.goto('./');
	await page.waitForLoadState('networkidle'); // let the app hydrate before handing it files
	await page.locator('input[type="file"]').first().setInputFiles(fixture('sample.jpg'));
	await expect(page.getByText('sample.jpg').first()).toBeVisible();
	await expect(page.getByRole('heading', { name: /image optimized/ })).toBeVisible();
	await expect(page.getByRole('button', { name: /Download ZIP/ })).toBeVisible();
});

test('optimizing an SVG preserves the appearance of CSS-styled shapes', async ({ page }) => {
	await page.addInitScript(() => {
		localStorage.setItem('squish-settings', JSON.stringify({ outputFormat: 'same' }));
	});
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10">
		<!-- The optimizer should remove this comment. -->
		<style>.paint[data-tone="warm"] { fill: #ff0000 } svg > .cool { fill: #0000ff }</style>
		<rect class="paint" data-tone="warm" width="10" height="10" />
		<rect class="cool" x="10" width="10" height="10" />
	</svg>`;
	await page.goto('./');
	await page.waitForLoadState('networkidle');
	await page
		.locator('input[type="file"]')
		.first()
		.setInputFiles({
			name: 'styled.svg',
			mimeType: 'image/svg+xml',
			buffer: Buffer.from(svg),
		});
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		page.getByLabel('Download', { exact: true }).click(),
	]);
	expect(download.suggestedFilename()).toMatch(/\.svg$/);
	const optimized = await readFile(await download.path(), 'utf8');
	expect(optimized).not.toContain('The optimizer should remove this comment.');
	const colors = await page.evaluate(async (markup) => {
		const img = new Image();
		img.src = `data:image/svg+xml,${encodeURIComponent(markup)}`;
		await img.decode();
		const canvas = document.createElement('canvas');
		canvas.width = 20;
		canvas.height = 10;
		const ctx = canvas.getContext('2d')!;
		ctx.drawImage(img, 0, 0);
		return [5, 15].map((x) => Array.from(ctx.getImageData(x, 5, 1, 1).data));
	}, optimized);
	expect(colors).toEqual([
		[255, 0, 0, 255],
		[0, 0, 255, 255],
	]);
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

test('home page is accessible and its drop zone opens the file picker', async ({ page }) => {
	await page.goto('./');
	await expectDropZoneOpensPicker(page);
	// The folder picker sits inside the drop area but is its own button
	const [folderChooser] = await Promise.all([
		page.waitForEvent('filechooser'),
		page.getByRole('button', { name: /select a folder/i }).click(),
	]);
	expect(folderChooser).toBeTruthy();
});

test('a HEIC photo converts even when the browser cannot decode HEIC natively', async ({
	page,
}) => {
	// Stand in for Windows/Linux and Chromium builds without a system HEIC decoder
	// (Playwright's Chromium on macOS may have one, which would hide the fallback).
	await page.addInitScript(() => {
		const native = window.createImageBitmap.bind(window);
		window.createImageBitmap = ((source: ImageBitmapSource, ...rest: unknown[]) =>
			source instanceof File && /\.hei[cf]$/i.test(source.name)
				? Promise.reject(new DOMException('HEIC is not supported', 'InvalidStateError'))
				: (native as (...args: unknown[]) => Promise<ImageBitmap>)(
						source,
						...rest
					)) as typeof createImageBitmap;
	});
	await page.goto('./');
	await page.waitForLoadState('networkidle');
	await page.locator('input[type="file"]').first().setInputFiles(fixture('sample.heic'));
	await expect(page.getByText('sample.heic').first()).toBeVisible();
	await expect(page.getByRole('heading', { name: /image optimized/ })).toBeVisible({
		timeout: 60_000,
	});
	await expect(page.getByRole('button', { name: /Download ZIP/ })).toBeVisible();
});

test('/heic is a real landing page that converts HEIC to JPG without touching saved settings', async ({
	page,
}) => {
	await page.goto('heic');
	await page.waitForLoadState('networkidle');
	await expect(page).toHaveTitle(/HEIC to JPG/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(/HEIC to JPG/);
	await expect(page.locator('link[rel="canonical"]')).toHaveCount(1);
	await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /\/Squish\/heic$/);
	await expectAccessible(page, 0);

	await page.locator('input[type="file"]').first().setInputFiles(fixture('sample.heic'));
	await expect(page.getByRole('heading', { name: /image optimized/ })).toBeVisible({
		timeout: 60_000,
	});
	// The preset is for this visit only: nothing is written to the user's saved settings
	const saved = await page.evaluate(() =>
		Object.keys(localStorage).filter((k) => k.includes('settings'))
	);
	expect(saved).toEqual([]);

	// The homepage links to it and keeps its own canonical
	await page.goto('./');
	await expect(page.getByRole('link', { name: /HEIC to JPG/ })).toBeVisible();
	await expect(page.locator('link[rel="canonical"]')).toHaveCount(1);
});

test('quality is one slider with a predicted size for the dropped image', async ({ page }) => {
	await page.goto('./');
	await page.waitForLoadState('networkidle');
	const slider = page.getByRole('slider', { name: 'Quality' });
	await expect(slider).toBeVisible();
	await expect(page.getByText('Best of both worlds')).toBeVisible();
	await expectAccessible(page, 0);

	await page.locator('input[type="file"]').first().setInputFiles(fixture('sample.jpg'));
	await expect(page.getByText(/≈ .*(KB|MB)/).first()).toBeVisible({ timeout: 60_000 });

	// Lossless is the far end of the same slider, not a separate button
	await slider.fill('3');
	await expect(page.getByText('No quality loss, larger files', { exact: false })).toBeVisible();
	await slider.fill('0');
	await expect(page.getByText('Smaller files — messaging, email')).toBeVisible();
});

test('Advanced options always start closed, even if an older visit left them open', async ({
	page,
}) => {
	await page.addInitScript(() => localStorage.setItem('squish-advanced-collapsed', 'false'));
	await page.goto('./');
	await page.waitForLoadState('networkidle');
	await expect(page.getByText('Metadata is removed')).toBeHidden();
	// The drop zone stays in view without scrolling
	const box = await page
		.getByRole('button', { name: /drop|browse|choose|select/i })
		.first()
		.boundingBox();
	expect(box?.y ?? Infinity).toBeLessThan(page.viewportSize()!.height);
});
