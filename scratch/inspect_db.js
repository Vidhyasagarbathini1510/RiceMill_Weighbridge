/**
 * Database Inspector Script
 * Run with: node scratch/inspect_db.js [table_name]
 */
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const os = require('os');

// Resolve dedicated Rice Mill AppData path
const baseAppData = process.env.APPDATA || (
  process.platform === 'darwin'
    ? path.join(os.homedir(), 'Library', 'Application Support')
    : path.join(os.homedir(), '.config')
);
const appDataDb = path.join(baseAppData, 'ricemill-weighbridge', 'ricemill_weighbridge.db');
const localDb = path.join(__dirname, '..', 'ricemill_weighbridge.db');
let dbPath = fs.existsSync(appDataDb) ? appDataDb : (fs.existsSync(localDb) ? localDb : appDataDb);

if (process.argv[2] && (process.argv[2].endsWith('.db') || fs.existsSync(process.argv[2]))) {
  dbPath = process.argv[2];
}

async function inspect() {
  if (!fs.existsSync(dbPath)) {
    console.log('Database file not found at:', dbPath);
    return;
  }

  const SQL = await initSqlJs();
  const filebuffer = fs.readFileSync(dbPath);
  const db = new SQL.Database(filebuffer);

  console.log('====================================================');
  console.log('📊 RICE MILL DATABASE INSPECTOR');
  console.log('📁 File:', dbPath);
  console.log('====================================================\n');

  // List all tables
  const tablesRes = db.exec("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'");
  const tables = tablesRes[0]?.values.map(v => v[0]) || [];

  console.log('📋 Existing Tables:');
  for (const t of tables) {
    const countRes = db.exec(`SELECT COUNT(*) FROM ${t}`);
    const count = countRes[0]?.values[0][0] || 0;
    console.log(`   - ${t.padEnd(25)} : ${count} records`);
  }
  console.log('\n----------------------------------------------------');

  const targetTable = process.argv[2];

  if (targetTable) {
    console.log(`\n🔍 Details for Table: [${targetTable}]`);
    const dataRes = db.exec(`SELECT * FROM ${targetTable} ORDER BY id DESC LIMIT 10`);
    if (dataRes.length > 0) {
      console.table(dataRes[0].values.map(row => {
        const obj = {};
        dataRes[0].columns.forEach((col, idx)   => {
          obj[col] = row[idx];
        });
        return obj;
      }));
    } else {
      console.log('   (Table is currently empty)');
    }
  } else {
    // Show quick sample of Purchase and Sales
    if (tables.includes('purchase_weighments')) {
      console.log('\n🌾 Latest Purchase Weighments (purchase_weighments):');
      const pRes = db.exec("SELECT dc_num, vehicle_no, supplier, material, bags, gross, tare, net, status FROM purchase_weighments ORDER BY id DESC LIMIT 5");
      if (pRes.length > 0) {
        console.table(pRes[0].values.map(row => ({
          DC: row[0], Vehicle: row[1], Supplier: row[2], Material: row[3], Bags: row[4], Gross: row[5], Tare: row[6], Net: row[7], Status: row[8]
        })));
      } else {
        console.log('   (No purchase records yet)');
      }
    }

    if (tables.includes('sales_weighments')) {
      console.log('\n📦 Latest Sales Weighments (sales_weighments):');
      const sRes = db.exec("SELECT dc_num, vehicle_no, party, material, bags, gross, tare, net, status FROM sales_weighments ORDER BY id DESC LIMIT 5");
      if (sRes.length > 0) {
        console.table(sRes[0].values.map(row => ({
          DC: row[0], Vehicle: row[1], Party: row[2], Material: row[3], Bags: row[4], Gross: row[5], Tare: row[6], Net: row[7], Status: row[8]
        })));
      } else {
        console.log('   (No sales records yet)');
      }
    }

    console.log('\n💡 Tip: To inspect a specific table in detail, run:');
    console.log('   node scratch/inspect_db.js <table_name>');
    console.log('   e.g.: node scratch/inspect_db.js rice_masters');
  }
}

inspect().catch(console.error);
