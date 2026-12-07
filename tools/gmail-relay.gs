const SIGNATURE_AGE_MS = 5 * 60 * 1000;
const RECEIPT_AGE_MS = 48 * 60 * 60 * 1000;
const MAX_PDF_BYTES = 5 * 1024 * 1024;
const MAX_REQUEST_CHARS = 8 * 1024 * 1024;
const RECIPIENT = /^[^@\s,<>;]+@[^@\s,<>;]+\.[^@\s,<>;]+$/;

function doPost(event) {
  try {
    const body = event && event.postData && event.postData.contents;
    if (!body || body.length > MAX_REQUEST_CHARS) return result_(false);

    const properties = PropertiesService.getScriptProperties();
    const secret = properties.getProperty('GMAIL_WEB_APP_SECRET');
    const { timestamp, payload, signature } = JSON.parse(body);
    const now = Date.now();
    if (!secret || typeof timestamp !== 'string' || !/^\d{13}$/.test(timestamp) ||
        Math.abs(now - Number(timestamp)) > SIGNATURE_AGE_MS || typeof payload !== 'string' ||
        typeof signature !== 'string' || !/^[a-f0-9]{64}$/.test(signature)) return result_(false);

    const expected = hex_(Utilities.computeHmacSha256Signature(`${timestamp}\n${payload}`, secret, Utilities.Charset.UTF_8));
    let difference = 0;
    for (let index = 0; index < expected.length; index++) {
      difference |= expected.charCodeAt(index) ^ signature.charCodeAt(index);
    }
    if (difference) return result_(false);

    const { to, subject, text, replyTo, idempotencyKey, attachments = [] } = JSON.parse(payload);
    if (typeof to !== 'string' || !RECIPIENT.test(to) ||
        typeof subject !== 'string' || !subject || subject.length > 250 || /[\r\n]/.test(subject) ||
        typeof text !== 'string' || !text || text.length > 100000 ||
        (replyTo !== undefined && (typeof replyTo !== 'string' || !RECIPIENT.test(replyTo))) ||
        typeof idempotencyKey !== 'string' || !/^[a-zA-Z0-9_-]{1,120}$/.test(idempotencyKey) ||
        !Array.isArray(attachments) || attachments.length > 1) return result_(false);

    const message = { to, subject, body: text, name: 'InternScout' };
    if (replyTo) message.replyTo = replyTo;
    if (attachments.length) {
      const { filename, content } = attachments[0];
      if (typeof filename !== 'string' || !/^[^/\\\r\n]{1,100}\.pdf$/i.test(filename) || typeof content !== 'string' ||
          content.length > Math.ceil(MAX_PDF_BYTES / 3) * 4) return result_(false);
      const bytes = Utilities.base64Decode(content);
      if (!bytes.length || bytes.length > MAX_PDF_BYTES) return result_(false);
      message.attachments = [Utilities.newBlob(bytes, 'application/pdf', filename)];
    }

    const receiptKey = `mail:${idempotencyKey}`;
    const fingerprint = hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, payload, Utilities.Charset.UTF_8));
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(3000)) return result_(false);
    try {
      const receipts = properties.getProperties();
      for (const [key, value] of Object.entries(receipts)) {
        if (key.startsWith('mail:') && Number(value.split(':', 1)[0]) < now - RECEIPT_AGE_MS) {
          properties.deleteProperty(key);
          delete receipts[key];
        }
      }
      if (receipts[receiptKey]) {
        const [, state, storedFingerprint] = receipts[receiptKey].split(':');
        return result_(state === 'sent' && fingerprint === storedFingerprint);
      }
      if (MailApp.getRemainingDailyQuota() < 1) return result_(false);
      // Reserve before sending so a timeout or interrupted execution cannot send twice.
      properties.setProperty(receiptKey, `${now}:pending:${fingerprint}`);
    } finally {
      lock.releaseLock();
    }

    MailApp.sendEmail(message);
    properties.setProperty(receiptKey, `${now}:sent:${fingerprint}`);
    return result_(true);
  } catch {
    // Keep application data and provider errors out of the web response and logs.
    return result_(false);
  }
}

function hex_(bytes) {
  return bytes.map((byte) => (byte & 255).toString(16).padStart(2, '0')).join('');
}

function result_(ok) {
  return ContentService.createTextOutput(JSON.stringify({ ok })).setMimeType(ContentService.MimeType.JSON);
}
