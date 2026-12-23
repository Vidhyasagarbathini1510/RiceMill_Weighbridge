'use strict';

const scannerService = require('../electron/services/scannerService');
const db = require('../electron/database/db');

async function testScannerWorkflow() {
  console.log('=== 1. INITIALIZING DATABASE ===');
  await db.init();
  console.log('Database initialized successfully.');

  console.log('\n=== 2. DETECTING SCANNERS ===');
  const devices = await scannerService.listScanners();
  console.log('Detected Scanners:', devices);

  console.log('\n=== 3. EXECUTING TEST SCAN ===');
  const scanResult = await scannerService.scanPage({
    transactionType: 'PURCHASE',
    dcNo: 'PUR-TEST-001',
    dpi: 150,
    colorMode: 'grayscale',
    allowMock: true
  });
  console.log('Scan Result:', {
    success: scanResult.success,
    fileName: scanResult.fileName,
    fileSize: scanResult.fileSize,
    mimeType: scanResult.mimeType,
    isMock: scanResult.isMock
  });

  if (!scanResult.success) {
    throw new Error('Scan failed');
  }

  console.log('\n=== 4. SAVING DOCUMENT RECORD IN SQLITE ===');
  const docRecord = db.saveTransactionDocument({
    transaction_type: 'PURCHASE',
    dc_no: 'PUR-TEST-001',
    doc_category: 'FARMER_PASSBOOK',
    file_name: scanResult.fileName,
    file_path: scanResult.filePath,
    mime_type: scanResult.mimeType,
    file_size: scanResult.fileSize,
    page_count: 1,
    notes: 'Test Farmer Pattadar Passbook'
  });
  console.log('Saved Document in SQLite:', docRecord);

  console.log('\n=== 5. RETRIEVING DOCUMENTS FOR DC ===');
  const fetchedDocs = db.getDocumentsByDc('PURCHASE', 'PUR-TEST-001');
  console.log(`Fetched ${fetchedDocs.length} document(s) for DC PUR-TEST-001:`, fetchedDocs);

  console.log('\n=== 6. CLEANING UP TEST DOCUMENT ===');
  const delResult = db.deleteTransactionDocument(docRecord.id);
  console.log('Delete Result:', delResult);

  const remaining = db.getDocumentsByDc('PURCHASE', 'PUR-TEST-001');
  console.log(`Remaining documents after delete: ${remaining.length}`);

  console.log('\n=== ALL SCANNER TESTS PASSED! ===');
}

testScannerWorkflow().catch(err => {
  console.error('Test failed with error:', err);
  process.exit(1);
});
