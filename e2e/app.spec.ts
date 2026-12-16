import { expect, test } from '@playwright/test';

test('visits the app root url', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.state')).toContainText('Your AniList list will live here');
});

test('the sign-in screen links to the privacy policy and credits AniList (6.1, 6.3)', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText(/from AniList\. Unofficial app, not affiliated with AniList\.$/)).toBeVisible();
  const link = page.getByRole('link', { name: 'Privacy policy' });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href', /\/JohnChourp\/anime-watch-planner\/blob\/main\/PRIVACY\.md$/);
  // Easy to tap: at least 44 px high.
  expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44);
});
