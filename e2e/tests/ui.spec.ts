import { test, expect } from '@playwright/test';
import { SEED_PASSWORD } from './helpers';

test('5. UI smoke: sign in and the overview renders live data', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.getByLabel('Email').fill('devops@phoenix.local');
  await page.getByLabel('Password').fill(SEED_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await expect(page.getByText('checkout-api').first()).toBeVisible();
});

test.fixme('6. Stage Mode shows the incident timeline live', async () => {
  // Needs the Stage Mode page (frontend agent, in progress). Drive: trigger, assert
  // timeline steps appear, click Approve, assert RESOLVED badge.
});

test.fixme('7. Incident details page shows investigation and memory influence', async () => {
  // Needs the IncidentDetails page (frontend agent, in progress).
});
