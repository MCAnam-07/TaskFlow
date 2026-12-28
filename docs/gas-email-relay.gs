/**
 * TaskFlow UMKM — Google Apps Script Free Email Relay ($0 / Gratis Pakai Gmail Pribadi)
 *
 * Cara pasang (2 menit, 100% gratis tanpa kartu kredit & tanpa beli domain):
 * 1. Buka https://script.google.com dengan akun Gmail Anda -> klik "New project".
 * 2. Hapus kode default, lalu tempel seluruh isi file ini.
 * 3. Ganti nilai RELAY_SECRET di bawah dengan kunci acak panjang (sama dengan secret
 *    APPS_SCRIPT_SECRET yang nanti Anda pasang di Supabase Edge Function).
 * 4. Klik "Deploy" -> "New deployment" -> pilih jenis "Web app":
 *      - Execute as: Me (akun Gmail Anda)
 *      - Who has access: Anyone
 *    Klik "Deploy", izinkan akses Gmail ("Advanced -> Go to ..."), lalu salin "Web app URL".
 * 5. Pasang secret di Supabase:
 *      npx supabase secrets set \
 *        EMAIL_PROVIDER="apps_script" \
 *        APPS_SCRIPT_WEBHOOK_URL="https://script.google.com/macros/s/XXXX/exec" \
 *        APPS_SCRIPT_SECRET="<KUNCI_ACAK_YANG_SAMA>"
 *
 * Keamanan:
 * - Hanya menerima request POST yang menyertakan `secret` yang cocok persis.
 * - Tidak membaca inbox Anda — hanya memakai MailApp.sendEmail untuk mengirim notifikasi keluar.
 */

const RELAY_SECRET = 'GANTI_DENGAN_SECRET_ACAK_MINIMAL_32_KARAKTER';
const DEFAULT_SENDER_NAME = 'TaskFlow UMKM';

function constantTimeMatch_(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse_({ ok: false, error: 'Empty payload' });
    }
    const payload = JSON.parse(e.postData.contents);
    if (!RELAY_SECRET || RELAY_SECRET === 'GANTI_DENGAN_SECRET_ACAK_MINIMAL_32_KARAKTER') {
      return jsonResponse_({ ok: false, error: 'RELAY_SECRET belum diganti' });
    }
    if (!constantTimeMatch_(String(payload.secret || ''), RELAY_SECRET)) {
      return jsonResponse_({ ok: false, error: 'Unauthorized' });
    }

    const to = String(payload.to || '').trim().toLowerCase();
    const subject = String(payload.subject || 'Notifikasi TaskFlow UMKM').slice(0, 200);
    const textBody = String(payload.text || '').slice(0, 4000);
    const htmlBody = payload.html ? String(payload.html).slice(0, 16000) : undefined;
    const senderName = String(payload.fromName || DEFAULT_SENDER_NAME).slice(0, 80);

    if (!to || to.indexOf('@') < 1) {
      return jsonResponse_({ ok: false, error: 'Invalid recipient email' });
    }

    const remainingQuota = MailApp.getRemainingDailyQuota();
    if (remainingQuota <= 0) {
      return jsonResponse_({ ok: false, error: 'Kuota harian Gmail gratis habis (reset besok)' });
    }

    MailApp.sendEmail({
      to: to,
      subject: subject,
      body: textBody || subject,
      htmlBody: htmlBody,
      name: senderName,
    });

    return jsonResponse_({
      ok: true,
      to: to,
      remainingQuota: MailApp.getRemainingDailyQuota(),
    });
  } catch (err) {
    return jsonResponse_({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}
