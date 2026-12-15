// The supplier side, end to end: invitation → self-registration → ID/PW + TOTP sign-in.
import { bizRegNo, uniq } from './lib/data.js';
import { expect, test } from './lib/fixtures.js';
import { nextTotp } from './lib/totp.js';

test('an invited supplier registers, enrolls an authenticator and signs in again', async ({ mcp, page }) => {
  const id = uniq().toLowerCase();
  const company = `E2E 포털협력사 ${id}`;
  const loginId = `e2e-${id}`;
  const password = `E2e!Portal-${id}`;
  const invite = await mcp.data<{ link: string }>('onboarding_invite', {
    companyName: company,
    email: `${loginId}@example.com`,
    contactName: '김협력',
  });
  expect(invite.link).toContain('/portal/register?token=');

  // 1. Self-registration from the e-mailed link.
  await page.goto(invite.link);
  await expect(page.getByRole('heading', { name: '협력사 등록' })).toBeVisible();
  await expect(page.getByLabel('상호 (법인명)')).toHaveValue(company);
  await page.getByLabel('사업자등록번호').fill(bizRegNo());
  await page.getByLabel('대표자').fill('홍길동');
  await page.getByLabel('로그인 아이디').fill(loginId);
  await page.getByLabel('비밀번호', { exact: true }).fill(password);
  await page.getByLabel('비밀번호 확인').fill(password);
  await page.getByRole('button', { name: '가입하기' }).click();
  await expect(page.getByText('가입이 완료되었습니다')).toBeVisible();
  await page.getByRole('button', { name: '로그인하러 가기' }).click();

  // 2. First sign-in: password, then authenticator enrollment with the manual key.
  const last = { step: null as number | null };
  await page.getByLabel('아이디').fill(loginId);
  await page.getByLabel('비밀번호').fill(password);
  await page.getByRole('button', { name: '로그인' }).click();
  await expect(page.getByRole('heading', { name: 'OTP 등록' })).toBeVisible();
  const secret = ((await page.getByTestId('totp-secret').textContent()) ?? '').replace(/\s/g, '');
  await page.getByLabel('인증 코드 (6자리)').fill(await nextTotp(secret, last));
  await page.getByRole('button', { name: '등록하고 계속' }).click();
  // A newly registered supplier lands on its registration application.
  await expect(page.getByRole('heading', { name: '협력사 등록 신청' })).toBeVisible();
  await expect(page.locator('.side-foot')).toContainText(loginId);

  // 3. The theme picker switches the whole portal to dark and remembers it.
  await page.getByRole('button', { name: '다크' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(9, 9, 11)');

  // 4. Sign out, then back in with a fresh code: the enrolled authenticator is required now.
  await page.getByRole('button', { name: '로그아웃' }).click();
  await page.getByLabel('아이디').fill(loginId);
  await page.getByLabel('비밀번호').fill(password);
  await page.getByRole('button', { name: '로그인' }).click();
  await expect(page.getByRole('heading', { name: '2단계 인증' })).toBeVisible();
  await page.getByLabel('인증 코드 (6자리)').fill('000000');
  await page.getByRole('button', { name: '확인' }).click();
  await expect(page.getByText('인증 코드가 올바르지 않습니다.')).toBeVisible();
  await page.getByLabel('인증 코드 (6자리)').fill(await nextTotp(secret, last));
  await page.getByRole('button', { name: '확인' }).click();
  await expect(page.getByRole('heading', { name: '협력사 등록 신청' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('a wrong password is refused with a generic message', async ({ page }) => {
  await page.goto('/portal/');
  await page.getByLabel('아이디').fill(`nobody-${uniq().toLowerCase()}`);
  await page.getByLabel('비밀번호').fill('Wrong-password-123');
  await page.getByRole('button', { name: '로그인' }).click();
  await expect(page.getByText('아이디 또는 비밀번호가 올바르지 않습니다.')).toBeVisible();
});
