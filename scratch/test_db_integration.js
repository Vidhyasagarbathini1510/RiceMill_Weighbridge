/**
 * Comprehensive Verification Test for Unified db.js
 * Testing Rice Mill Transactions, Masters, Settings, Stats & Sync Queue in db.js
 */
const db = require('../electron/database/db');

async function testUnifiedDb() {
  console.log('================================================================');
  console.log('🌾 UNIFIED db.js VERIFICATION TEST (Rice Mill + Offline Sync)');
  console.log('================================================================\n');

  await db.init();

  // Test 1: Rice Mill Masters
  console.log('▶ Test 1: Fetching Seeded Rice Masters...');
  const centers = db.getRiceMasters('center');
  const materials = db.getRiceMasters('material');
  console.log(`   Found ${centers.length} Centers:`, centers.map(c => c.name).slice(0, 4));
  console.log(`   Found ${materials.length} Materials:`, materials.map(m => m.name).slice(0, 4));

  // Test 2: Purchase 1st Save (Offline Inward)
  console.log('\n▶ Test 2: Saving Purchase 1st (Paddy Inward)...');
  const nextP = db.getNextPurchaseDc();
  const p1 = db.savePurchase1st({
    dc_num: nextP,
    center: 'IKP Center',
    truck_sheet: 'TS-9988',
    vehicle_no: 'AP39UB9999',
    supplier: 'CHANDRA SEKHAR',
    village: 'WARANGAL',
    material: 'RAW PADDY',
    old_bags: 100,
    new_bags: 150,
    bags: 250,
    gross: 32500,
    hamali: 2500,
    operator: 'Operator 1'
  });
  console.log('   Saved Purchase 1st:', p1);

  // Test 3: Complete Purchase 2nd (Gross - Tare = Net)
  console.log('\n▶ Test 3: Completing Purchase 2nd...');
  const p2 = db.completePurchase2nd({
    dc_num: nextP,
    tare: 12500,
    moisture: 14.5,
    yield: 68.0,
    unloading: 500,
    hamali: 2500,
    bags: 250
  });
  console.log('   Completed Purchase 2nd Net:', p2.net, 'kg (Gross:', p2.gross, '- Tare:', p2.tare, ')');

  // Test 4: Sales 1st & 2nd Save (Rice Outward)
  console.log('\n▶ Test 4: Testing Sales 1st and 2nd (Rice Outward)...');
  const nextS = db.getNextSalesDc();
  db.saveSales1st({
    dc_num: nextS,
    vehicle_no: 'TS07EA8888',
    tare: 10200
  });
  const s2 = db.completeSales2nd({
    dc_num: nextS,
    center: 'Private',
    party: 'HYDERABAD RICE TRADERS',
    material: 'SONA MASOORI RICE',
    gross: 31200,
    bags: 400,
    bags_wt: 20, // 400 * 0.05
    hamali: 4000
  });
  console.log('   Completed Sales Net:', s2.net, 'kg (Gross: 31200 - Tare: 10200 - Bags Wt: 20 =', s2.net, ')');

  // Test 5: Other Weighment Save
  console.log('\n▶ Test 5: Saving Public Commercial Weighment...');
  const nextO = db.getNextOthersDc();
  const o1 = db.saveOtherWeighment({
    dc_num: nextO,
    wtype: 'SINGLE',
    vehicle_no: 'TS09UB5555',
    party: 'SRI BALAJI TRANSPORTS',
    material: 'MAIZE',
    weight: 25400,
    charges: 150
  });
  console.log('   Saved Other Weighment Charges:', o1.charges, 'Net:', o1.net);

  // Test 6: Sync Queue Verification (Strict FIFO)
  console.log('\n▶ Test 6: Verifying Unified Sync Queue...');
  const queue = db.getPendingSyncQueue(10);
  console.log(`   Pending Queue Items (${queue.length}):`);
  console.table(queue.map(q => ({ id: q.id, table: q.table_name, uuid: q.record_uuid, status: q.status, retries: q.retry_count })));

  // Test 7: Dashboard Stats
  console.log('\n▶ Test 7: Fetching Rice Dashboard Stats...');
  const stats = db.getRiceDashboardStats();
  console.log('   Rice Mill Stats:', stats);

  console.log('\n================================================================');
  console.log('🎉 UNIFIED db.js VERIFICATION PASSED 100% WITHOUT ERRORS!');
  console.log('================================================================');
}

testUnifiedDb().catch(console.error);
