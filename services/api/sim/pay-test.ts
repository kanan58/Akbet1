// Checks Ethiopian bank SMS parsing, webhook HMAC/secret auth, PIN hashing, fake receipt detection, and ref normalization.
import { createHmac } from "node:crypto";
import {
  getAutoReleaseMaxEtb,
  hashPin,
  isFakeReceiptReason,
  normalizeTxRef,
  parseBankSms,
  receiptVerifyUrl,
  verifyPin,
  verifySmsWebhookAuth,
} from "../src/pay/sms.ts";

let fails = 0;
const ok = (name: string, cond: boolean) => { console.log((cond ? "PASS " : "FAIL ") + name); if (!cond) fails++; };

ok("normalizeTxRef strips punctuation and uppercases", normalizeTxRef(" ft-2433 7abc ") === "FT24337ABC");

const cbe = parseBankSms("Dear Customer, your account 10001234 has been credited with ETB 1,500.00. Ref: FT24337ABC12. Thank you for banking with CBE.");
ok("parses CBE SMS bank, amount, and txRef", cbe !== null && cbe.bankName === "CBE" && cbe.amount === 1500 && cbe.txRef === "FT24337ABC12");

const telebirr = parseBankSms("You have received 250.50 Birr from 0911223344 via telebirr. Transaction ID: BL98XY1234.");
ok("parses Telebirr SMS bank, amount, and txRef", telebirr !== null && telebirr.bankName === "Telebirr" && telebirr.amount === 250.5 && telebirr.txRef === "BL98XY1234");

const siinqee = parseBankSms("Siinqee Bank: ETB 4,200 credited to account 20001122. Reference No: SQ99887766");
ok("parses Siinqee SMS bank, amount, and txRef", siinqee !== null && siinqee.bankName === "Siinqee" && siinqee.amount === 4200 && siinqee.txRef === "SQ99887766");

ok("rejects unparseable SMS lacking ref/amount", parseBankSms("Hello friend please call me") === null);

const secret = "test_sms_webhook_secret_12345";
const body = JSON.stringify({ rawText: "CBE ETB 500 Ref: FT12345678" });
const sig = createHmac("sha256", secret).update(body).digest("hex");
ok("verifySmsWebhookAuth accepts valid HMAC signature", verifySmsWebhookAuth({ rawBody: body, signatureHeader: sig, secret }).ok);
ok("verifySmsWebhookAuth accepts sha256= prefixed HMAC", verifySmsWebhookAuth({ rawBody: body, signatureHeader: `sha256=${sig}`, secret }).ok);
ok("verifySmsWebhookAuth accepts matching shared secret header", verifySmsWebhookAuth({ rawBody: body, secretHeader: secret, secret }).ok);
ok("verifySmsWebhookAuth rejects invalid signature with 401", (() => {
  const r = verifySmsWebhookAuth({ rawBody: body, signatureHeader: "00".repeat(32), secret });
  return !r.ok && r.status === 401;
})());
ok("verifySmsWebhookAuth rejects missing server secret with 503", (() => {
  const r = verifySmsWebhookAuth({ rawBody: body, signatureHeader: sig, secret: "" });
  return !r.ok && r.status === 503;
})());

const pinHash = hashPin("2580");
ok("verifyPin accepts matching agent PIN", verifyPin("2580", pinHash));
ok("verifyPin rejects wrong agent PIN", !verifyPin("9999", pinHash));
ok("verifyPin rejects non-digit PIN", !verifyPin("abcd", pinHash));

ok("isFakeReceiptReason detects fake_receipt code", isFakeReceiptReason("Rejected", "fake_receipt"));
ok("isFakeReceiptReason detects fake slip phrasing", isFakeReceiptReason("Customer uploaded Fake Slip"));
ok("isFakeReceiptReason ignores ordinary mismatch reason", !isFakeReceiptReason("Money not received yet"));

ok("getAutoReleaseMaxEtb defaults to 5000", getAutoReleaseMaxEtb({}) === 5000);
ok("getAutoReleaseMaxEtb respects valid env override", getAutoReleaseMaxEtb({ AUTO_RELEASE_MAX_ETB: "2500" }) === 2500);

ok("receiptVerifyUrl builds CBE URL for FT refs", receiptVerifyUrl("CBE", "FT24337ABC12") === "https://apps.cbe.com.et:100/?id=FT24337ABC12");
ok("receiptVerifyUrl builds Telebirr URL", receiptVerifyUrl("Telebirr", "BL98XY1234") === "https://transactioninfo.ethiotelecom.et/receipt/BL98XY1234");

process.exit(fails ? 1 : 0);
