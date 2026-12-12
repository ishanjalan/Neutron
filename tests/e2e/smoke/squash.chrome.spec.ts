import { execFileSync } from 'node:child_process';
import { test, expect } from '@playwright/test';
import { fixture } from './fixtures';

test.beforeEach(async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem('squash-onboarding-seen', 'true'));
});

test.describe('installed Chrome MP4 export', () => {
	test('downloads an MP4 with decodable H.264 video and AAC audio', async ({ page }) => {
		await page.goto('./');
		await page.waitForLoadState('networkidle');
		await page.locator('input[type="file"]').first().setInputFiles(fixture('sample-av.mp4'));
		const mp4 = page
			.getByRole('group', { name: 'Output format' })
			.getByRole('button', { name: 'MP4', exact: true });
		await expect(mp4).toBeEnabled();
		await expect(mp4).toHaveAttribute('aria-pressed', 'true');
		await page.getByRole('button', { name: 'Compress (1)', exact: true }).click();
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Download video', exact: true }).click(),
		]);
		expect(download.suggestedFilename()).toBe('sample-av-compressed.mp4');
		const output = execFileSync(
			'ffprobe',
			[
				'-v',
				'error',
				'-count_frames',
				'-show_entries',
				'stream=codec_name,codec_type,nb_read_frames',
				'-of',
				'json',
				await download.path(),
			],
			{ encoding: 'utf8' }
		);
		const { streams } = JSON.parse(output);
		expect(streams).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					codec_type: 'video',
					codec_name: 'h264',
					nb_read_frames: expect.stringMatching(/^[1-9]\d*$/),
				}),
				expect.objectContaining({
					codec_type: 'audio',
					codec_name: 'aac',
					nb_read_frames: expect.stringMatching(/^[1-9]\d*$/),
				}),
			])
		);
	});
});
