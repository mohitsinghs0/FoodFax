import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAndroidUpiIntentUri,
  buildGpayLaunchUri,
  buildUpiAppLaunchUri,
  GPAY_ANDROID_PACKAGE,
  isTrustedSignedUpiUri,
  PAYTM_ANDROID_PACKAGE,
  PHONEPE_ANDROID_PACKAGE,
  PLATFORM_MERCHANT_NAME,
  PLATFORM_UPI_ID,
  sanitizeCheckoutUpiData,
} from './orderValidation.ts';

const ANDROID_CHROME_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
const IOS_SAFARI_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

test('buildGpayLaunchUri uses Android intent:// URI and omits unsigned tr= on Android', () => {
  const uri = buildGpayLaunchUri(
    {
      pa: PLATFORM_UPI_ID,
      pn: PLATFORM_MERCHANT_NAME,
      am: 120,
      tr: 'ord-1774804000-123',
      tn: 'FoodFax Order ord-1774804000-123',
    },
    { userAgent: ANDROID_CHROME_UA }
  );

  assert.ok(uri.startsWith('intent://pay?'));
  assert.ok(uri.includes(`#Intent;scheme=upi;package=${GPAY_ANDROID_PACKAGE};end;`));
  assert.ok(uri.includes(`pa=${encodeURIComponent(PLATFORM_UPI_ID)}`));
  assert.ok(uri.includes('pn=Mohit%20Santosh%20Singh'));
  assert.ok(!uri.includes('+'));
  assert.ok(uri.includes('am=120.00'));
  assert.ok(!uri.includes('&tr='), 'unsigned tr= must be omitted to prevent merchant-intent declines');
});

test('buildUpiAppLaunchUri targets native packages on Android and schemes on iOS', () => {
  const params = {
    pa: PLATFORM_UPI_ID,
    pn: PLATFORM_MERCHANT_NAME,
    am: 49.5,
    tr: 'ord-99',
    tn: 'FoodFax Order ord-99',
  };

  const phonepeAndroid = buildUpiAppLaunchUri('phonepe', params, { userAgent: ANDROID_CHROME_UA });
  const paytmAndroid = buildUpiAppLaunchUri('paytm', params, { userAgent: ANDROID_CHROME_UA });
  const bhimAndroid = buildUpiAppLaunchUri('bhim', params, { userAgent: ANDROID_CHROME_UA });
  const gpayIos = buildUpiAppLaunchUri('gpay', params, { userAgent: IOS_SAFARI_UA });

  assert.ok(phonepeAndroid.includes(`package=${PHONEPE_ANDROID_PACKAGE};end;`));
  assert.ok(paytmAndroid.includes(`package=${PAYTM_ANDROID_PACKAGE};end;`));
  assert.ok(bhimAndroid.startsWith('upi://pay?'));
  assert.ok(gpayIos.startsWith('tez://upi/pay?'));
  assert.ok(!gpayIos.includes('&tr='));
});

test('isTrustedSignedUpiUri accepts valid signed BharatPe URI and blocks FoodAds or unsigned links', () => {
  const validSigned =
    `upi://pay?pa=${encodeURIComponent(PLATFORM_UPI_ID)}&pn=Mohit%20Santosh%20Singh&am=150.00&cu=INR&tr=ORD123456&mc=5814&sign=MEUCIQDa1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p`;
  const foodAdsSigned =
    'upi://pay?pa=foodads@upi&pn=FoodAds&am=1.04&cu=INR&tr=ORD123&sign=MEUCIQDa1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p';
  const unsigned =
    `upi://pay?pa=${encodeURIComponent(PLATFORM_UPI_ID)}&pn=Mohit%20Santosh%20Singh&am=150.00&cu=INR&tr=ORD123456`;

  assert.equal(isTrustedSignedUpiUri(validSigned, PLATFORM_UPI_ID), true);
  assert.equal(isTrustedSignedUpiUri(foodAdsSigned, PLATFORM_UPI_ID), false);
  assert.equal(isTrustedSignedUpiUri(unsigned, PLATFORM_UPI_ID), false);
});

test('sanitizeCheckoutUpiData captures valid NPCI-signed gateway link while preserving canonical QR fallback', () => {
  const baseData = {
    paymentId: 'ord-1',
    orderId: 'ord-1',
    amount: 85,
    qrCode: 'https://api.qrserver.com/v1/create-qr-code/?data=original',
    upiLink: `upi://pay?pa=${encodeURIComponent(PLATFORM_UPI_ID)}&pn=Mohit%20Santosh%20Singh&am=85.00&cu=INR`,
    payUrl: 'upi://pay?pa=bharatpe2e0p0d8x5a59798%40unitype',
    expiresAt: '2026-12-31T00:00:00.000Z',
    status: 'pending',
  };

  const validSignedGatewayUri =
    `upi://pay?pa=${encodeURIComponent(PLATFORM_UPI_ID)}&pn=Mohit%20Santosh%20Singh&am=85.00&cu=INR&tr=ORD1&mc=5814&sign=MEUCIQDa1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p`;

  const sanitizedValid = sanitizeCheckoutUpiData(
    baseData,
    {
      paymentId: 'pay-real-1',
      amount: 85,
      upiLink: validSignedGatewayUri,
      status: 'pending',
    },
    85
  );

  assert.equal(sanitizedValid.signedUpiLink, validSignedGatewayUri);
  assert.equal(sanitizedValid.amount, 85);

  const gpayFromSigned = buildGpayLaunchUri(
    {
      pa: PLATFORM_UPI_ID,
      pn: PLATFORM_MERCHANT_NAME,
      am: 85,
      tr: 'ord-1',
      tn: 'FoodFax Order ord-1',
    },
    { userAgent: ANDROID_CHROME_UA, signedUpiLink: sanitizedValid.signedUpiLink }
  );

  assert.equal(
    gpayFromSigned,
    buildAndroidUpiIntentUri(validSignedGatewayUri, GPAY_ANDROID_PACKAGE)
  );
  assert.ok(gpayFromSigned.includes('sign=MEUCIQDa1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p'));

  const sanitizedTampered = sanitizeCheckoutUpiData(
    baseData,
    {
      paymentId: 'pay-bad',
      amount: 1.04,
      upiLink: validSignedGatewayUri,
    },
    85
  );
  assert.equal(sanitizedTampered.signedUpiLink, undefined);
  assert.equal(sanitizedTampered.amount, 85);
});
