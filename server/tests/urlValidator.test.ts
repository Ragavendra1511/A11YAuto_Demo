import test from 'node:test';
import assert from 'node:assert/strict';
import { isPrivateOrReservedIp, validateScanTargetUrl } from '../src/security/urlValidator.js';

test('blocks private and reserved IP ranges', () => {
  assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('10.0.0.5'), true);
  assert.equal(isPrivateOrReservedIp('172.16.10.2'), true);
  assert.equal(isPrivateOrReservedIp('192.168.1.20'), true);
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('::1'), true);
  assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('93.184.216.34'), false);
});

test('blocks non-http protocols and localhost unless allow-listed', async () => {
  const fileCheck = await validateScanTargetUrl('file:///etc/passwd', []);
  assert.equal(fileCheck.valid, false);

  const localCheck = await validateScanTargetUrl('http://localhost:3000/page', []);
  assert.equal(localCheck.valid, false);

  const allowlistedCheck = await validateScanTargetUrl('http://localhost:3000/page', ['localhost:3000']);
  assert.equal(allowlistedCheck.valid, true);
  assert.equal(allowlistedCheck.allowlisted, true);
});

test('blocks DNS resolution to internal IP when not allow-listed', async () => {
  const result = await validateScanTargetUrl('https://internal.corp.example', [], async () => [
    { address: '10.20.30.40' },
  ]);
  assert.equal(result.valid, false);
  assert.match(result.reason || '', /internal ip/i);

  const publicResult = await validateScanTargetUrl('https://example.com', [], async () => [
    { address: '93.184.216.34' },
  ]);
  assert.equal(publicResult.valid, true);
});
