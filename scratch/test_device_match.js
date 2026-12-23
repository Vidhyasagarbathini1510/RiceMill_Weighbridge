'use strict';

const scannerService = require('../electron/services/scannerService');

async function test() {
  console.log('--- 1. List Devices ---');
  const devices = await scannerService.listScanners();
  console.log('Devices:', devices);

  if (devices.length > 0) {
    const devId = devices[0].id;
    console.log('\n--- 2. Testing Scan with Device ID:', devId, '---');
    const res = await scannerService.scanPage({
      deviceId: devId,
      transactionType: 'PURCHASE',
      dcNo: 'PUR-ID-TEST',
      dpi: 150,
      colorMode: 'grayscale',
      allowMock: false
    });
    console.log('Result with ID:', res);
  }
}

test().catch(console.error);
