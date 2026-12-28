import { expect, test } from '@playwright/test';

test.describe('TaskFlow UMKM E2E & Offline Persistence', () => {
  test('onboards local UMKM, creates task & project, navigates all modules, works offline, and persists across reload', async ({
    page,
    context,
  }) => {
    await page.goto('/');

    // 1. Register local UMKM owner (Email Pemilik is now mandatory)
    await expect(page.getByText('TaskFlow UMKM').first()).toBeVisible();
    await page.getByLabel('Nama Pemilik *').fill('Andi Makassar');
    await page.getByLabel('Email Pemilik *').fill('andi.e2e@kopilosari.id');
    await page.getByLabel('Username *').fill('andi.e2e');
    await page.getByLabel('Password Lokal (min. 6 karakter) *').fill('Rahasia123!');
    await page.getByLabel('Nama Usaha *').fill('Warung Kopi Losari');
    await page.getByRole('button', { name: 'Buat Akun & Mulai Gunakan Offline' }).click();

    await expect(page.getByRole('heading', { name: 'Dashboard Operasional' })).toBeVisible({
      timeout: 15000,
    });

    // Wait briefly so PWA service worker (if registered) settles
    await page.waitForTimeout(800);

    // 2. Navigate to Productivity and create a task
    const isMobile = (page.viewportSize()?.width ?? 1280) < 1024;
    if (isMobile) {
      await page.getByRole('button', { name: 'Tugas', exact: true }).click();
    } else {
      await page.getByTestId('nav-productivity').click();
    }
    await expect(page.getByRole('heading', { name: 'Pusat Produktivitas' })).toBeVisible();

    await page.getByTestId('btn-new-task').click();
    await page.getByLabel('Judul Tugas *').fill('Restock Susu UHT 2 Karton');
    await page.getByTestId('btn-save-task').click();
    await expect(page.getByText('Restock Susu UHT 2 Karton')).toBeVisible();

    // 3. Switch to Kanban view
    await page.getByRole('button', { name: 'Kanban' }).click();
    await expect(page.getByText('Restock Susu UHT 2 Karton')).toBeVisible();

    // 4. Verify offline behavior: go offline, create another task, verify persistence after reload!
    await context.setOffline(true);
    await expect(
      page.locator('header').getByText(isMobile ? 'Offline' : 'Mode Offline', { exact: true }),
    ).toBeVisible();

    await page.getByTestId('btn-new-task').click();
    await page.getByLabel('Judul Tugas *').fill('Tugas Dibuat Saat Offline');
    await page.getByTestId('btn-save-task').click();
    await expect(page.getByText('Tugas Dibuat Saat Offline')).toBeVisible();

    // Bring network back to serve Vite preview shell if SW isn't active on http non-TLS or reload directly
    await context.setOffline(false);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Dashboard Operasional' })).toBeVisible({
      timeout: 15000,
    });

    // Re-open Productivity and verify both tasks persisted in IndexedDB
    if (isMobile) {
      await page.getByRole('button', { name: 'Tugas', exact: true }).click();
    } else {
      await page.getByTestId('nav-productivity').click();
    }
    await expect(page.getByText('Restock Susu UHT 2 Karton')).toBeVisible();
    await expect(page.getByText('Tugas Dibuat Saat Offline')).toBeVisible();

    // 5. Desktop check: visit Team (mandatory email), Automation, Reports, and Settings (Sync, Notifications + Free Email, Security/2FAS Auth, Backup & License tabs)
    if (!isMobile) {
      await page.getByTestId('nav-team').click();
      await expect(page.getByRole('heading', { name: /Manajemen Tim/i })).toBeVisible();
      await page.getByRole('button', { name: /Tambah Anggota/i }).click();
      await expect(page.getByTestId('input-member-email')).toBeVisible();
      await expect(page.getByTestId('checkbox-member-email-notif')).toBeChecked();
      await page.getByLabel('Nama Lengkap *').fill('Siti Barista');
      await page.getByTestId('input-member-email').fill('siti.barista@kopilosari.id');
      await page.getByTestId('btn-save-member').click();
      await expect(page.getByText('siti.barista@kopilosari.id')).toBeVisible();
      await expect(page.getByText('Notif Email Aktif').first()).toBeVisible();

      await page.getByTestId('nav-automation').click();
      await expect(page.getByRole('heading', { name: /Automation Center/i })).toBeVisible();

      await page.getByTestId('nav-reports').click();
      await expect(page.getByRole('heading', { name: /Pusat Laporan/i })).toBeVisible();

      await page.getByTestId('nav-settings').click();
      await expect(page.getByRole('heading', { name: /Pengaturan, Backup & Lisensi Offline/i })).toBeVisible();
      await page.getByTestId('settings-tab-sync').click();
      await expect(page.getByTestId('input-supabase-url')).toBeVisible();
      await expect(page.getByTestId('btn-enable-workspace-sync')).toBeVisible();

      // Verify Notifications tab: background reminder settings, Free ($0) Email Notifications card & VAPID Web Push UI
      await page.getByTestId('settings-tab-notifications').click();
      await expect(page.getByTestId('badge-notif-permission')).toBeVisible();
      await expect(page.getByTestId('card-free-email-notifications')).toBeVisible();
      await expect(page.getByTestId('notif-user-email')).toContainText('andi.e2e@kopilosari.id');
      await expect(page.getByTestId('btn-goto-verify-email')).toBeVisible();
      await expect(page.getByTestId('select-task-reminder-hours')).toBeVisible();
      await expect(page.getByTestId('input-vapid-public-key')).toBeVisible();
      await page.getByTestId('btn-resync-alarms').click();
      await expect(page.getByTestId('notif-feedback-banner')).toContainText(/Sinkronisasi selesai/i);

      // Verify Security tab: Email + offline 2FAS Auth / TOTP QR code generation
      await page.getByTestId('settings-tab-security').click();
      await expect(page.getByTestId('input-account-email')).toHaveValue('andi.e2e@kopilosari.id');
      await page.getByTestId('btn-begin-totp').click();
      await expect(page.getByTestId('totp-qr-image')).toBeVisible();
      await expect(page.getByTestId('totp-manual-secret')).toBeVisible();

      await page.getByTestId('settings-tab-backup').click();
      await expect(page.getByText('Enkripsi AES-256-GCM (Direkomendasikan)')).toBeVisible();
      await page.getByTestId('settings-tab-license').click();
      await expect(page.getByText('Identitas Unik Perangkat Ini')).toBeVisible();
      await expect(page.getByTestId('device-unique-id')).toHaveText(/^TFDEV-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/);
      await expect(page.getByTestId('device-unique-key')).toHaveText(/^TFKEY-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/);
      await expect(page.getByTestId('btn-copy-device-request')).toBeVisible();
      await expect(page.getByText('Status Lisensi Offline')).toBeVisible();
      await expect(page.getByTestId('license-verification-mode')).toContainText(
        /Kompatibel Langsung dengan License Generator Admin/i,
      );

      // Test pasting a tampered/invalid JSON shows clear inline error feedback
      await page.getByTestId('license-json-textarea').fill('{"formatVersion":1,"algorithm":"ECDSA-P256-SHA256","payload":{"license_id":"TFL-FAKE","product":"TaskFlow UMKM","tier":"business_plus","licensee_name":"Test","licensee_email":"","max_businesses":99,"max_members":99,"max_devices":5,"issued_at":"2026-01-01T00:00:00.000Z","expires_at":null,"transfer_policy":""},"signatureBase64":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=="}');
      await page.getByTestId('btn-activate-license').click();
      await expect(page.getByTestId('license-feedback-banner')).toContainText(
        /Tanda tangan digital lisensi tidak valid/i,
      );
    }
  });

  test('generates distinct unique Device ID and Device Key on two different browser devices', async ({
    browser,
    viewport,
  }) => {
    // Desktop-only verification to avoid redundant mobile runs
    test.skip((viewport?.width ?? 1280) < 1024, 'Run cross-device identity check on desktop project');

    async function onboardAndReadDeviceLicenseInfo(username: string, businessName: string) {
      const ctx = await browser.newContext();
      const p = await ctx.newPage();
      await p.goto('/');
      await p.getByLabel('Nama Pemilik *').fill('Pemilik ' + username);
      await p.getByLabel('Email Pemilik *').fill(`${username}@umkm.id`);
      await p.getByLabel('Username *').fill(username);
      await p.getByLabel('Password Lokal (min. 6 karakter) *').fill('Rahasia123!');
      await p.getByLabel('Nama Usaha *').fill(businessName);
      await p.getByRole('button', { name: 'Buat Akun & Mulai Gunakan Offline' }).click();
      await expect(p.getByRole('heading', { name: 'Dashboard Operasional' })).toBeVisible({
        timeout: 15000,
      });
      await p.getByTestId('nav-settings').click();
      await p.getByTestId('settings-tab-license').click();
      await expect(p.getByTestId('device-unique-id')).toHaveText(/^TFDEV-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/);
      const deviceId = (await p.getByTestId('device-unique-id').textContent())?.trim() ?? '';
      const deviceKey = (await p.getByTestId('device-unique-key').textContent())?.trim() ?? '';
      await expect(p.getByTestId('license-verification-mode')).toContainText(/ECDSA P-256/i);
      await ctx.close();
      return { deviceId, deviceKey };
    }

    const devA = await onboardAndReadDeviceLicenseInfo('dev.a', 'Usaha Perangkat A');
    const devB = await onboardAndReadDeviceLicenseInfo('dev.b', 'Usaha Perangkat B');

    expect(devA.deviceId).not.toBe(devB.deviceId);
    expect(devA.deviceKey).not.toBe(devB.deviceKey);
  });

  test('auto-opens Gabung Tim tab for both short ?join=XXXX-XXXX verification code and legacy TFJOIN link cleanly', async ({
    page,
    viewport,
  }) => {
    test.skip((viewport?.width ?? 1280) < 1024, 'Run invite deep-link check on desktop project');

    // 1. Short verification code link (/?join=K7M4-9P2X)
    await page.goto('/?join=K7M4-9P2X');
    await expect(page.getByRole('heading', { name: /Gabung Tim Usaha/i })).toBeVisible();
    await expect(page.getByTestId('join-invite-input')).toHaveValue('K7M4-9P2X');
    await expect(page.getByTestId('btn-preview-invite')).toBeVisible();
    await expect(page.getByTestId('join-pin-input')).toBeVisible();
    await expect(page.getByTestId('btn-join-team')).toBeVisible();
    expect(page.url()).not.toContain('join=');

    // 2. Legacy / BYO TFJOIN token link (still requires separate 6-digit PIN)
    const payload = {
      v: 1,
      code: 'K7M4-9P2X',
      business_name: 'Kopi Nusantara Online',
      member_name: 'Siti Kasir',
      username: 'siti.kasir',
      role: 'staff',
      requires_pin: true,
      supabase_url: 'https://demo-umkm.supabase.co',
      supabase_key: 'sb_publishable_demo_key_123456',
    };
    const token =
      'TFJOIN:' + Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');

    await page.goto(`/?join=${encodeURIComponent(token)}`);

    await expect(page.getByRole('heading', { name: /Gabung Tim Usaha/i })).toBeVisible();
    await expect(page.getByTestId('join-invite-preview')).toContainText('Kopi Nusantara Online');
    await expect(page.getByTestId('join-invite-preview')).toContainText('Siti Kasir');
    await expect(page.getByTestId('join-username-input')).toHaveValue('siti.kasir');
    await expect(page.getByTestId('join-pin-input')).toBeVisible();
    await expect(page.getByTestId('btn-join-team')).toBeVisible();
    // Sensitive ?join= parameter should be stripped from the address bar
    expect(page.url()).not.toContain('join=');
  });
});


