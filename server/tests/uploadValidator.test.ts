import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeFilename, validatePdfBuffer } from '../src/security/uploadValidator.js';

test('sanitizes dangerous path characters from filenames', () => {
  assert.equal(sanitizeFilename('../../evil<file>.pdf'), 'evil_file_.pdf');
  assert.equal(sanitizeFilename('report'), 'report.pdf');
});

test('validates PDF magic bytes, extension, and size limits', () => {
  const validPdf = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF', 'latin1');
  const ok = validatePdfBuffer(validPdf, 'sample.pdf', 'application/pdf', 1024 * 1024);
  assert.equal(ok.valid, true);

  const wrongExt = validatePdfBuffer(validPdf, 'sample.txt', 'application/pdf', 1024 * 1024);
  assert.equal(wrongExt.valid, false);

  const badMagic = Buffer.from('NOT A PDF', 'utf8');
  const notPdf = validatePdfBuffer(badMagic, 'fake.pdf', 'application/pdf', 1024 * 1024);
  assert.equal(notPdf.valid, false);

  const tooBig = validatePdfBuffer(validPdf, 'big.pdf', 'application/pdf', 5);
  assert.equal(tooBig.valid, false);
});
