import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../api/client.js';
import Loader from '../components/Loader.jsx';
import CameraManagement from './CameraManagement.jsx';
import OperatorLogins from './OperatorLogins.jsx';
import DcNumberSettings from '../components/DcNumberSettings.jsx';
import LogViewer from '../components/LogViewer.jsx';
import UpdateSettings from '../components/UpdateSettings.jsx';
import { PRINTER_TEMPLATES, getSelectedTemplate, setSelectedTemplate, generateSlipHtml, printTicket, getPrinterConfig, setPrinterConfig, getPaperForTemplate } from '../utils/printHelper.js';
import { RPT_TEMPLATE_CATALOGUE } from '../utils/rptSlipTemplates.js';
import { getCompanyDetails, saveCompanyDetails } from '../utils/classicReportPrinter.js';
import {
  RPT_HEADER_MODES, getRptHeaderMode, setRptHeaderMode,
  getRptHeaderGap, setRptHeaderGap, getCompanyHeaderLines
} from '../utils/rptPageHeader.js';

// Display names for the slip templates. The `id` is the value stored in
// localStorage and handed to generateSlipHtml/printTicket — it must stay
// exactly as it is. Only the wording shown to the operator lives here, so the
// picker reads as plain language instead of "IMAGE-4".
const TEMPLATE_CATALOGUE = [
  // The Crystal Reports designs come first — these are the layouts the site
  // already prints, so they are what an operator is normally looking for.
  ...RPT_TEMPLATE_CATALOGUE,
  { id: 'TEMPLATE 1 - CLASSIC BLUE', name: 'Classic Blue', detail: 'Blue header band, full field grid', paper: 'A5' },
  { id: 'TEMPLATE 2 - MODERN MINIMAL', name: 'Modern Minimal', detail: 'Clean layout with QR code', paper: 'A5' },
  { id: 'TEMPLATE 3 - INDUSTRIAL STYLE', name: 'Industrial', detail: 'Hazard stripe header', paper: 'A5' },
  { id: 'TEMPLATE 4 - PROFESSIONAL CORPORATE', name: 'Corporate', detail: 'Hex badge, formal look', paper: 'A5' },
  { id: 'TEMPLATE 5 - COMPACT RECEIPT STYLE', name: 'Compact Receipt', detail: 'Dotted receipt style', paper: 'Slip' },
  { id: 'TEMPLATE 7 - AMR INFRA', name: 'AMR INFRA (A4 Dual Slip with CCTV Images)', detail: '2-Up A4 layout with vehicle CCTV camera snapshots', paper: 'A4' },
  { id: 'IMAGE-4', name: 'Standard Slip', detail: 'Matches the printed sample', paper: 'A5' },
  { id: 'IMAGE-1', name: 'Minimalist', detail: 'Modern corporate, light rules', paper: 'A5' },
  { id: 'IMAGE-2', name: 'Industrial Challan', detail: 'Full challan with all fields', paper: 'A4' },
  { id: 'IMAGE-3', name: 'Dual Weight Certificate', detail: 'Gross and tare certificate', paper: 'A4' },
  { id: 'IMAGE-5', name: 'Thermal Receipt', detail: 'For 80mm thermal printers', paper: '80mm' },
  { id: 'IMAGE-6', name: 'Paddy Gate Pass', detail: 'Inward gate pass layout', paper: 'A5' },
  { id: 'IMAGE-7', name: 'Executive Tax Invoice', detail: 'Invoice with tax summary', paper: 'A4' },
  { id: 'RAW', name: 'Dot-Matrix Slip', detail: 'ESC/P text, 5in continuous form, auto form feed', paper: 'RAW' }
];

// Sample ticket used for every preview and for Test Print, so what the operator
// sees on screen is exactly what the test page prints.
const PREVIEW_TICKET = {
  dcNum: '270', vehicle: 'AP39UB9999', material: 'RAW PADDY', party: 'SRI BALAJI TRADERS', supplier: 'CHANDRA SEKHAR', center: 'IKP Center', destination: 'WARANGAL',
  source: 'Mill Gate', gross: '32500', tare: '12500', net: '20000', bags: 250, old_bags: 100, new_bags: 150, hamali: 2500, moisture: 14.5, yield: 68.0,
  driver: 'RAMESH', gstin: '36AAAAA0000A1Z5', siteAddress: 'WARANGAL',
  date: '20-08-2026', time: '14:30', tareDate: '20-08-2026', tareTime: '15:15'
};

// Lets the browser actually paint before we hand control to a blocking call
// (a native confirm(), or an IPC round trip that stalls the main process while
// SQLite VACUUMs and rewrites the file). React commits state synchronously but
// the frame is only composited on the next tick — without this wait the button
// still reads "Clear Selected Table" for the whole operation, which looks like
// a frozen label. Two rAFs plus a macrotask guarantee one composited frame.
const waitForPaint = () => new Promise((resolve) => {
  requestAnimationFrame(() => {
    requestAnimationFrame(() => setTimeout(resolve, 0));
  });
});

// How long a Notice banner stays on screen before it dismisses itself.
const NOTICE_TIMEOUT_MS = 4000;

const BAUD_RATES = ['110', '300', '1200', '2400', '4800', '9600', '19200', '38400', '57600', '115200', '230400', '460800', '921600'];

// Values must match the parsers in electron/socket/SerialPortReader.js.
const INDICATOR_PROTOCOLS = [
  { value: 'Weitex', label: 'Weitex (z-delimited continuous stream / 2400 baud)' },
  { value: 'Icom', label: 'Icom (: delimited, /10 scale)' },
  { value: 'Essae', label: 'Eassey / Essae (: delimited, deduplicated)' },
  { value: 'Avery', label: 'Avery (Standard ASCII CR/LF)' },
  { value: 'Generic', label: 'Generic ASCII (CR/LF)' },
];

export default function Settings() {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState('rice_masters');
  const [msg, setMsg] = useState('');
  const [selectedTemplate, setSelectedTemplateState] = useState(getSelectedTemplate());
  const [showFullPreviewModal, setShowFullPreviewModal] = useState(false);
  // The dropdown carries only the id, so the name, paper size and description
  // shown beneath it are looked up from the catalogue on each render.
  const selectedTemplateInfo = TEMPLATE_CATALOGUE.find(t => t.id === selectedTemplate) || null;
  // The Crystal layouts are what the site already prints, so they get their own
  // group at the top of the list rather than being mixed in with the app designs.
  const rptTemplates = TEMPLATE_CATALOGUE.filter(t => t.id.startsWith('RPT-'));
  const appTemplates = TEMPLATE_CATALOGUE.filter(t => !t.id.startsWith('RPT-'));
  // The paper follows the template: picking a layout picks the sheet it was
  // drawn for, and that is the sheet the print job asks Windows for. Read from
  // the print setup rather than from the catalogue caption so what is shown here
  // cannot say one thing while the driver is told another.
  const selectedPaper = getPaperForTemplate(selectedTemplate);

  // Page header printed above the slip. Held in state purely so the preview
  // below re-renders the moment the choice changes.
  const [rptHeaderMode, setRptHeaderModeState] = useState(getRptHeaderMode());
  const [rptHeaderGap, setRptHeaderGapState] = useState(getRptHeaderGap());

  const handleRptHeaderModeChange = (mode) => {
    setRptHeaderMode(mode);
    setRptHeaderModeState(mode);
  };

  const handleRptHeaderGapChange = (px) => {
    const value = Math.max(0, Number(px) || 0);
    setRptHeaderGap(value);
    setRptHeaderGapState(value);
  };
  const [printersList, setPrintersList] = useState([]);
  const [hardwarePrinterConfig, setHardwarePrinterConfig] = useState(getPrinterConfig());
  const [isPrinterSetupOpen, setIsPrinterSetupOpen] = useState(false);

  const handleSaveHardwarePrinter = () => {
    setPrinterConfig(hardwarePrinterConfig);
    setMsg('Hardware Printer Settings saved successfully!');
    setIsPrinterSetupOpen(false);
  };

  const handleTemplateChange = (tpl) => {
    setSelectedTemplateState(tpl);
    setSelectedTemplate(tpl);
    // The paper comes with the template, so the message says which sheet the
    // operator has just switched the printer to.
    setMsg(`Printer template updated to ${tpl} — printing on ${getPaperForTemplate(tpl).label}`);
  };

  // 1. Primary Scale Settings State
  const [commSettings, setCommSettings] = useState({
    scaleType: 'serial',
    scaleIp: '192.168.0.50',
    comPort: 'COM7',
    baudRate: '9600',
    company: 'Weitex'
  });

  // 2. Unmanned Scale Settings State
  const [unmannedSettings, setUnmannedSettings] = useState({
    scaleType: 'serial',
    scaleIp: '192.168.0.51',
    comPort: 'COM1',
    baudRate: '9600',
    company: 'Icom'
  });

  // 3. RFID Settings State
  const [rfidSettings, setRfidSettings] = useState({
    scaleType: 'serial',
    scaleIp: '192.168.0.52',
    comPort: 'COM1',
    baudRate: '9600',
    rfIdNo: 'RFID-01'
  });

  const [availablePorts, setAvailablePorts] = useState([]);

  // Server & Company Sync State
  const [syncSettings, setSyncSettings] = useState({
    companyId: '',
    masterSyncUrl: 'https://crusher.norissolutions.com/backend/api/weighbridge/pending',
    boulderSyncUrl: 'https://crusher.norissolutions.com/backend/api/ricemill-weighments.php?type=purchase',
    salesSyncUrl: 'https://crusher.norissolutions.com/backend/api/ricemill-weighments.php?type=sales',
    yardSyncUrl: 'https://crusher.norissolutions.com/backend/api/ricemill-weighments.php?type=other'
  });

  const [isCompanyIdSaved, setIsCompanyIdSaved] = useState(false);
  const [showUnlock, setShowUnlock] = useState(false);
  const [unlockPassword, setUnlockPassword] = useState('');

  // Guards against a second port scan starting while the previous one is still
  // running. Without it, a burst of queued timers (for example after a modal
  // dialog has blocked the UI thread) fires several scans back to back.
  const portScanInFlight = useRef(false);

  const refreshSerialPorts = () => {
    if (window.electronAPI && window.electronAPI.listSerialPorts) {
      if (portScanInFlight.current) return;
      portScanInFlight.current = true;
      window.electronAPI.listSerialPorts()
        .then((ports) => {
          if (ports && Array.isArray(ports)) {
            setAvailablePorts(ports);
          } else {
            setAvailablePorts([]);
          }
        })
        .catch(err => {
          console.error('[Settings] Error listing serial ports:', err);
          setAvailablePorts([]);
        })
        .finally(() => { portScanInFlight.current = false; });
    }
  };

  // Only scan serial ports while the Communication tab is on screen — it is the
  // only tab with port dropdowns. Scanning while the operator is on Clearing or
  // Camera IP Settings just loads the main process for nothing.
  useEffect(() => {
    if (activeTab !== 'comm') return;
    refreshSerialPorts();
    const portsInterval = setInterval(refreshSerialPorts, 3000);
    return () => clearInterval(portsInterval);
  }, [activeTab]);

  useEffect(() => {
    if (window.electronAPI && window.electronAPI.getPrinters) {
      window.electronAPI.getPrinters().then((printers) => {
        if (printers && Array.isArray(printers)) {
          setPrintersList(printers);
        }
      }).catch(err => console.error('[Settings] Error fetching printers:', err));
    }

    api.settings().then((s) => {
      if (s) {
        setIsCompanyIdSaved(!!s.company_id);
        const purchaseUrl = (s.purchase_sync_url && !s.purchase_sync_url.includes('weighbridge/boulders'))
          ? s.purchase_sync_url
          : ((s.boulder_sync_url && !s.boulder_sync_url.includes('weighbridge/boulders')) ? s.boulder_sync_url : 'https://crusher.norissolutions.com/backend/api/ricemill-weighments.php?type=purchase');
        const salesUrl = (s.sales_sync_url && !s.sales_sync_url.includes('weighbridge/sales'))
          ? s.sales_sync_url
          : 'https://crusher.norissolutions.com/backend/api/ricemill-weighments.php?type=sales';
        const otherUrl = (s.other_sync_url && !s.other_sync_url.includes('weighbridge/yard'))
          ? s.other_sync_url
          : ((s.yard_sync_url && !s.yard_sync_url.includes('weighbridge/yard')) ? s.yard_sync_url : 'https://crusher.norissolutions.com/backend/api/ricemill-weighments.php?type=other');

        setSyncSettings({
          companyId: s.company_id || '',
          masterSyncUrl: s.master_sync_url || 'https://crusher.norissolutions.com/backend/api/weighbridge/pending',
          boulderSyncUrl: purchaseUrl,
          salesSyncUrl: salesUrl,
          yardSyncUrl: otherUrl
        });

        const activePort = s.comPort || 'COM7';
        setCommSettings({
          scaleType: s.scaleType || 'serial',
          scaleIp: s.scaleIp || '192.168.0.50',
          comPort: activePort,
          baudRate: s.baudRate || '9600',
          company: s.protocol || 'Weitex'
        });

        setUnmannedSettings({
          scaleType: s.unmannedScaleType || 'serial',
          scaleIp: s.unmannedScaleIp || '192.168.0.51',
          comPort: s.unmannedComPort || 'COM1',
          baudRate: s.unmannedBaudRate || '9600',
          company: s.unmannedProtocol || 'Icom'
        });

        setRfidSettings({
          scaleType: s.rfidScaleType || 'serial',
          scaleIp: s.rfidScaleIp || '192.168.0.52',
          comPort: s.rfidComPort || 'COM1',
          baudRate: s.rfidBaudRate || '9600',
          rfIdNo: s.rfIdNo || 'RFID-01'
        });
      }
    }).catch(err => console.error('[Settings] Error fetching settings:', err));
  }, []);

  const handleSaveSerialSettings = async () => {
    try {
      await api.saveSetting('scaleType', commSettings.scaleType);
      await api.saveSetting('scaleIp', commSettings.scaleIp);
      await api.saveSetting('comPort', commSettings.comPort);
      await api.saveSetting('baudRate', commSettings.baudRate);
      await api.saveSetting('protocol', commSettings.company);
      setMsg(`Primary Scale settings saved: Connection type is ${commSettings.scaleType.toUpperCase()}`);
    } catch (e) {
      setMsg('Error saving serial settings: ' + e.message);
    }
  };

  const handleSaveUnmannedSettings = async () => {
    try {
      await api.saveSetting('unmannedScaleType', unmannedSettings.scaleType);
      await api.saveSetting('unmannedScaleIp', unmannedSettings.scaleIp);
      await api.saveSetting('unmannedComPort', unmannedSettings.comPort);
      await api.saveSetting('unmannedBaudRate', unmannedSettings.baudRate);
      await api.saveSetting('unmannedProtocol', unmannedSettings.company);
      setMsg(`Unmanned Scale settings saved: Connection type is ${unmannedSettings.scaleType.toUpperCase()}`);
    } catch (e) {
      setMsg('Error saving unmanned settings: ' + e.message);
    }
  };

  const handleSaveRfidSettings = async () => {
    try {
      await api.saveSetting('rfidScaleType', rfidSettings.scaleType);
      await api.saveSetting('rfidScaleIp', rfidSettings.scaleIp);
      await api.saveSetting('rfidComPort', rfidSettings.comPort);
      await api.saveSetting('rfidBaudRate', rfidSettings.baudRate);
      await api.saveSetting('rfIdNo', rfidSettings.rfIdNo);
      setMsg(`RFID settings saved: Connection type is ${rfidSettings.scaleType.toUpperCase()}`);
    } catch (e) {
      setMsg('Error saving RFID settings: ' + e.message);
    }
  };

  const handleSaveSyncSettings = async () => {
    try {
      await api.saveSetting('company_id', syncSettings.companyId);
      await api.saveSetting('master_sync_url', syncSettings.masterSyncUrl);
      await api.saveSetting('purchase_sync_url', syncSettings.boulderSyncUrl);
      await api.saveSetting('boulder_sync_url', syncSettings.boulderSyncUrl);
      await api.saveSetting('sales_sync_url', syncSettings.salesSyncUrl);
      await api.saveSetting('other_sync_url', syncSettings.yardSyncUrl);
      await api.saveSetting('yard_sync_url', syncSettings.yardSyncUrl);
      setMsg(`Server & Sync settings updated! Company ID: ${syncSettings.companyId}`);
      if (syncSettings.companyId) {
        setIsCompanyIdSaved(true);
      }
    } catch (e) {
      setMsg('Error saving sync settings: ' + e.message);
    }
  };

  // Re-opens the Cloud Sync form after it has been locked. Gated by the SOFTWARE
  // OWNER password — deliberately not the site admin password used elsewhere in
  // Settings, so a customer's admin cannot re-point this machine to another
  // tenant. The password is verified in the main process (see main.js), so no
  // hash or secret is present in this bundle. Saved values are kept, so the form
  // reappears pre-filled — pressing Save locks it again.
  const handleUnlockSyncSettings = async () => {
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }
    if (!unlockPassword) {
      setMsg('⚠️ Please enter the Software Owner Password to unlock the configuration.');
      return;
    }

    let authorised = false;
    try {
      if (window.electronAPI && window.electronAPI.verifyOwnerPassword) {
        authorised = await window.electronAPI.verifyOwnerPassword(unlockPassword);
      } else {
        setMsg('⚠️ Owner verification is unavailable outside the desktop app.');
        return;
      }
    } catch (e) {
      setMsg('⚠️ Could not verify the owner password: ' + e.message);
      return;
    }

    if (!authorised) {
      setMsg('⚠️ Incorrect Software Owner Password. Unauthorized action!');
      setUnlockPassword('');
      return;
    }

    setIsCompanyIdSaved(false);
    setShowUnlock(false);
    setUnlockPassword('');
    setMsg('Cloud Sync configuration unlocked — edit the values, then press Save to lock it again.');
  };

  // 2. Printer Settings State
  const [printerSettings, setPrinterSettings] = useState({
    printerName: 'POS-80 Thermal Printer',
    copies: '2',
    slipHeader: 'NORIS WEIGHBRIDGE SYSTEM',
    slipFooter: 'Thank you! Drive Safely.'
  });

  // 3. Address Settings State. Seeded from whatever the report masthead is
  // currently using, so opening the tab shows what actually prints.
  const [addressSettings, setAddressSettings] = useState(() => ({
    ...getCompanyDetails(),
    phone: '+91 98765 43210',
    gstin: '37AAAAA0000A1Z5'
  }));
  const [addressSaved, setAddressSaved] = useState(false);

  const handleSaveAddress = () => {
    saveCompanyDetails({
      companyName: addressSettings.companyName,
      address1: addressSettings.address1,
      address2: addressSettings.address2
    });
    setAddressSaved(true);
    setTimeout(() => setAddressSaved(false), 2500);
  };

  // 4. RFID Cards State (Tab: RF IDs Adding)
  const [rfidForm, setRfidForm] = useState({
    cardNumber: '',
    vehicle: '',
    material: 'BOULDERS',
    contractor: ''
  });
  const [rfidList, setRfidList] = useState([]);

  // 5. Transporter Vehicles State
  const [transporterForm, setTransporterForm] = useState({ transporter: '', vehicleNo: '', capacity: '' });
  const [transporterList, setTransporterList] = useState([]);

  // 6. Get Old DC State
  const [searchDc, setSearchDc] = useState('');
  const [oldDcResult, setOldDcResult] = useState(null);

  // 7. Clearing Tab States
  const [clearTableSelected, setClearTableSelected] = useState('purchase_weighments');
  const [clearAdminPassword, setClearAdminPassword] = useState('');
  const [deletePurchasePretare, setDeletePurchasePretare] = useState('NO');
  const [deleteSalesPretare, setDeleteSalesPretare] = useState('NO');
  const [isClearing, setIsClearing] = useState(false);
  const [isPurgingPreTare, setIsPurgingPreTare] = useState(false);

  // Auto Data Cleanup & Retention States
  const [autoCleanupEnabled, setAutoCleanupEnabled] = useState(true);
  const [autoCleanupDays, setAutoCleanupDays] = useState(1);
  const [autoCleanupTables, setAutoCleanupTables] = useState('all');
  const [lastCleanupInfo, setLastCleanupInfo] = useState(null);
  const [isPurgingManual, setIsPurgingManual] = useState(false);
  const [cleanupStatusText, setCleanupStatusText] = useState('Idle (Protected)');

  useEffect(() => {
    if (activeTab === 'clearing' && window.electronAPI && window.electronAPI.getCleanupConfig) {
      window.electronAPI.getCleanupConfig().then(cfg => {
        if (cfg) {
          setAutoCleanupEnabled(cfg.enabled !== false);
          setAutoCleanupDays(cfg.days || 1);
          setAutoCleanupTables(cfg.tables || 'all');
          setLastCleanupInfo({
            lastRun: cfg.lastRun,
            lastResult: cfg.lastResult
          });
        }
      }).catch(() => {});
    }
  }, [activeTab]);

  const handleSaveAutoCleanupPolicy = async (e) => {
    if (e) e.preventDefault();
    try {
      if (window.electronAPI && window.electronAPI.setCleanupConfig) {
        const res = await window.electronAPI.setCleanupConfig({
          enabled: autoCleanupEnabled,
          days: Number(autoCleanupDays) || 1,
          tables: autoCleanupTables
        });
        if (res && res.success) {
          setMsg(`Auto-Cleanup Policy saved: ${autoCleanupEnabled ? `Enabled (${autoCleanupDays} Day(s) retention)` : 'Disabled'}`);
        }
      }
    } catch (err) {
      setMsg('Error saving auto cleanup policy: ' + err.message);
    }
  };

  const handleManualPurgeNow = async () => {
    if (isPurgingManual) return;
    setIsPurgingManual(true);
    setCleanupStatusText('Cleaning synchronized records older than retention period...');
    setMsg('Purging records older than retention period, please wait...');
    try {
      await waitForPaint();
      if (window.electronAPI && window.electronAPI.purgeOldRecords) {
        const res = await window.electronAPI.purgeOldRecords({
          days: Number(autoCleanupDays) || 1,
          tables: autoCleanupTables
        });
        if (res && res.success) {
          setLastCleanupInfo({
            lastRun: res.timestamp,
            lastResult: res
          });
          setCleanupStatusText(`Completed: ${res.totalDeleted} records purged, ${res.reclaimedFormatted} reclaimed.`);
          setMsg(`Success: ${res.totalDeleted} synchronized records purged. Reclaimed ${res.reclaimedFormatted} storage.`);
        } else {
          setMsg('Cleanup notice: ' + (res?.error || 'Failed to complete cleanup'));
          setCleanupStatusText('Idle (Notice: ' + (res?.error || 'No records affected') + ')');
        }
      }
    } catch (err) {
      setMsg('Error during manual cleanup: ' + err.message);
      setCleanupStatusText('Error: ' + err.message);
    } finally {
      setIsPurgingManual(false);
    }
  };

  // Auto-dismiss the Notice banner.
  const busy = isClearing || isPurgingPreTare || isPurgingManual;
  useEffect(() => {
    if (!msg || busy) return undefined;
    const timer = setTimeout(() => setMsg(''), NOTICE_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [msg, busy]);

  const handleClearSelectedTable = async (e) => {
    if (e) e.preventDefault();
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }
    if (isClearing) return;
    if (!clearAdminPassword) {
      setMsg('⚠️ Please enter your Login Password to authorize clearing data.');
      return;
    }

    const currentUsername = user?.username || 'admin';
    try {
      if (window.electronAPI && window.electronAPI.login) {
        const authRes = await window.electronAPI.login({ username: currentUsername, password: clearAdminPassword });
        if (!authRes || !authRes.success) {
          setMsg('⚠️ Incorrect Login Password. Unauthorized action!');
          return;
        }
      } else {
        await api.login(currentUsername, clearAdminPassword);
      }
    } catch (authErr) {
      setMsg('⚠️ Incorrect Login Password. Unauthorized action!');
      return;
    }

    const labels = {
      purchase_weighments: 'Purchase Weighments (Paddy Inward)',
      sales_weighments: 'Sales Weighments (Rice Outward)',
      other_weighments: 'Other Weighments',
      rice_masters: 'Rice Mill Masters',
      sync_queue: 'Sync Queue',
      all: 'ALL TABLES (RESET ALL)'
    };

    const targetLabel = labels[clearTableSelected] || clearTableSelected;

    setIsClearing(true);
    setMsg(`Clearing '${targetLabel}' and compacting the database, please wait...`);
    try {
      await waitForPaint();
      const res = await api.clearTable(clearTableSelected);
      if (res && (res.success || res === true)) {
        setMsg(`Success: All records from '${targetLabel}' table have been permanently deleted.`);
        setClearAdminPassword('');
      } else {
        setMsg('Failed to clear table: ' + (res?.error || 'Unknown error'));
      }
    } catch (err) {
      console.error(err);
      setMsg('Error clearing table: ' + err.message);
    } finally {
      setIsClearing(false);
    }
  };

  const handleSavePreTareSettings = async (e) => {
    if (e) e.preventDefault();
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }
    if (isPurgingPreTare) return;
    const pDel = deletePurchasePretare === 'YES';
    const sDel = deleteSalesPretare === 'YES';

    if (!pDel && !sDel) {
      setMsg('PreTare Settings saved.');
      return;
    }

    setIsPurgingPreTare(true);
    setMsg('Purging the selected PreTare records, please wait...');
    try {
      await waitForPaint();
      const res = await api.clearPreTare(pDel, sDel);
      if (res && (res.success || res === true)) {
        setMsg('Selected PreTare records have been purged from local database.');
        setDeletePurchasePretare('NO');
        setDeleteSalesPretare('NO');
      } else {
        setMsg('Error purging PreTare records: ' + (res?.error || 'Unknown error'));
      }
    } catch (err) {
      console.error(err);
      setMsg('Error purging PreTare records: ' + err.message);
    } finally {
      setIsPurgingPreTare(false);
    }
  };

  // Save RFID
  const handleSaveRfid = (e) => {
    if (e) e.preventDefault();
    if (!rfidForm.cardNumber || !rfidForm.vehicle) {
      setMsg('⚠️ Please enter Card Number and Vehicle');
      return;
    }
    const newEntry = { id: Date.now(), ...rfidForm };
    setRfidList([newEntry, ...rfidList]);
    setRfidForm({ cardNumber: '', vehicle: '', material: 'BOULDERS', contractor: '' });
    setMsg('RFID Card saved successfully.');
  };

  const handleDeleteRfid = (id) => {
    setRfidList(rfidList.filter(r => r.id !== id));
    setMsg('RFID Card deleted.');
  };

  // Search Old DC
  const handleSearchOldDc = (e) => {
    e.preventDefault();
    if (!searchDc) return;
    setOldDcResult({
      dcNum: searchDc.toUpperCase(),
      date: new Date().toLocaleDateString(),
      vehicle: 'AP 39 AB 1234',
      material: 'BOULDERS',
      gross: '12,560 kg',
      tare: '6,670 kg',
      net: '5,890 kg',
      contractor: 'RAO CONTRACTS'
    });
  };

  // ==================== Rice Mill Masters & Settings States ====================
  const [riceCenters, setRiceCenters] = useState([]);
  const [riceMaterials, setRiceMaterials] = useState([]);
  const [riceSuppliers, setRiceSuppliers] = useState([]);
  const [riceParties, setRiceParties] = useState([]);
  const [riceVillages, setRiceVillages] = useState([]);

  const [newCenterName, setNewCenterName] = useState('');
  const [newMaterialName, setNewMaterialName] = useState('');
  const [newSupplier, setNewSupplier] = useState({ name: '', phone: '', address: '' });
  const [newParty, setNewParty] = useState({ name: '', phone: '', address: '', code: '' });
  const [newVillageName, setNewVillageName] = useState('');
  const [riceGodowns, setRiceGodowns] = useState([]);
  const [riceHamaliNames, setRiceHamaliNames] = useState([]);
  const [newGodownName, setNewGodownName] = useState('');
  const [newHamaliName, setNewHamaliName] = useState('');

  const [riceSettings, setRiceSettings] = useState({
    mill_name: 'SRI LAKSHMI GANESH RICE INDUSTRIES',
    mill_tagline: 'Modern High Tech Rice Mill & Weighbridge',
    mill_address: 'Industrial Area, Bypass Road',
    mill_phone: '+91 98765 43210',
    mill_gstin: '36AAAAA0000A1Z5',
    license_expiry: '12-02-2027',
    default_bag_tare_wt: '0.58',
    default_hamali_rate: '10',
    default_moisture_limit: '17'
  });

  const loadRiceData = async () => {
    try {
      const [c, m, s, p, v, g, h, setts] = await Promise.all([
        api.rice.getMasters('center'),
        api.rice.getMasters('material'),
        api.rice.getMasters('supplier'),
        api.rice.getMasters('party'),
        api.rice.getMasters('village'),
        api.rice.getMasters('godown'),
        api.rice.getMasters('hamali_name'),
        api.rice.getRiceSettings()
      ]);
      setRiceCenters(c || []);
      setRiceMaterials(m || []);
      setRiceSuppliers(s || []);
      setRiceParties(p || []);
      setRiceVillages(v || []);
      setRiceGodowns(g || []);
      setRiceHamaliNames(h || []);
      if (setts && Object.keys(setts).length > 0) {
        setRiceSettings(prev => ({ ...prev, ...setts }));
      }
    } catch (e) {
      console.error('[Settings] Error loading rice data:', e);
    }
  };

  useEffect(() => {
    loadRiceData();
  }, []);

  const handleAddCenter = async (e) => {
    e.preventDefault();
    if (!newCenterName.trim()) return;
    await api.rice.addMasterItem({ category: 'center', name: newCenterName.trim() });
    setNewCenterName('');
    setMsg('Center added successfully.');
    loadRiceData();
  };

  const handleDeleteCenter = async (id) => {
    await api.rice.deleteMasterItem(id);
    setMsg('Center deleted.');
    loadRiceData();
  };

  const handleAddMaterial = async (e) => {
    e.preventDefault();
    if (!newMaterialName.trim()) return;
    await api.rice.addMasterItem({ category: 'material', name: newMaterialName.trim() });
    setNewMaterialName('');
    setMsg('Material added successfully.');
    loadRiceData();
  };

  const handleDeleteMaterial = async (id) => {
    await api.rice.deleteMasterItem(id);
    setMsg('Material deleted.');
    loadRiceData();
  };

  const handleAddSupplier = async (e) => {
    e.preventDefault();
    if (!newSupplier.name.trim()) return;
    await api.rice.addMasterItem({
      category: 'supplier',
      name: newSupplier.name.trim(),
      phone: newSupplier.phone.trim(),
      address: newSupplier.address.trim()
    });
    setNewSupplier({ name: '', phone: '', address: '' });
    setMsg('Supplier / Farmer added successfully.');
    loadRiceData();
  };

  const handleDeleteSupplier = async (id) => {
    await api.rice.deleteMasterItem(id);
    setMsg('Supplier deleted.');
    loadRiceData();
  };

  const handleAddParty = async (e) => {
    e.preventDefault();
    if (!newParty.name.trim()) return;
    await api.rice.addMasterItem({
      category: 'party',
      name: newParty.name.trim(),
      phone: newParty.phone.trim(),
      address: newParty.address.trim(),
      code: newParty.code.trim()
    });
    setNewParty({ name: '', phone: '', address: '', code: '' });
    setMsg('Party / Customer added successfully.');
    loadRiceData();
  };

  const handleDeleteParty = async (id) => {
    await api.rice.deleteMasterItem(id);
    setMsg('Party deleted.');
    loadRiceData();
  };

  const handleAddVillage = async (e) => {
    e.preventDefault();
    if (!newVillageName.trim()) return;
    await api.rice.addMasterItem({ category: 'village', name: newVillageName.trim() });
    setNewVillageName('');
    setMsg('Village added successfully.');
    loadRiceData();
  };

  const handleDeleteVillage = async (id) => {
    await api.rice.deleteMasterItem(id);
    setMsg('Village deleted.');
    loadRiceData();
  };

  const handleAddGodown = async (e) => {
    e.preventDefault();
    const name = newGodownName.trim().toUpperCase();
    if (!name) return;
    if (riceGodowns.some(g => String(g.name).toUpperCase() === name)) {
      setMsg(`Godown "${name}" already exists.`);
      return;
    }
    await api.rice.addMasterItem({ category: 'godown', name });
    setNewGodownName('');
    setMsg('Godown added successfully.');
    loadRiceData();
  };

  const handleAddHamaliName = async (e) => {
    e.preventDefault();
    const name = newHamaliName.trim().toUpperCase();
    if (!name) return;
    if (riceHamaliNames.some(h => String(h.name).toUpperCase() === name)) {
      setMsg(`Hamali name "${name}" already exists.`);
      return;
    }
    await api.rice.addMasterItem({ category: 'hamali_name', name });
    setNewHamaliName('');
    setMsg('Hamali name added successfully.');
    loadRiceData();
  };

  const handleDeleteSimpleMaster = async (id, label) => {
    await api.rice.deleteMasterItem(id);
    setMsg(`${label} deleted.`);
    loadRiceData();
  };

  const handleSaveRiceSettings = async (e) => {
    if (e) e.preventDefault();
    await api.rice.saveRiceSettingsBulk(riceSettings);
    setMsg('Rice Mill Profile & Operational Defaults saved successfully!');
  };

  const isAdmin = user?.role === 'admin';
  const ADMIN_ONLY_TABS = ['operators', 'clearing', 'auditlogs', 'errorlogs'];

  const allTabs = [
    { id: 'rice_masters', label: '🌾 Rice Mill Masters' },
    { id: 'rice_defaults', label: '🏢 Mill Profile & Defaults' },
    { id: 'comm', label: '🔌 Scale Communication' },
    { id: 'printer', label: '🖨️ Printer Setting' },
    { id: 'address', label: '🏢 Address Setting' },
    { id: 'scanner', label: '📥 Document Scanner' },
    { id: 'camera', label: '📷 Camera IP Settings' },
    { id: 'operators', label: '👤 Operators Logins' },
    { id: 'dcseq', label: '🔢 DC Numbers' },
    { id: 'clearing', label: '🗑️ Data Maintenance' },
    { id: 'update', label: '⬇️ Software Update' },
    { id: 'auditlogs', label: '🧾 Audit Logs' },
    { id: 'errorlogs', label: '⚠️ Error Logs' }
  ];
  // Operators can open Settings and pick a tab, but admin-only tabs are hidden.
  const tabs = isAdmin ? allTabs : allTabs.filter((t) => !ADMIN_ONLY_TABS.includes(t.id));

  // Scanner Tab State
  const [scannerDevices, setScannerDevices] = useState([]);
  const [selectedScannerId, setSelectedScannerId] = useState('');
  const [scannerTestDpi, setScannerTestDpi] = useState(150);
  const [scannerTestColor, setScannerTestColor] = useState('color');
  const [isTestingScan, setIsTestingScan] = useState(false);
  const [testScanResult, setTestScanResult] = useState(null);
  const [scannerStatusMsg, setScannerStatusMsg] = useState('');

  const loadScannerDevices = async () => {
    try {
      const res = await api.scanner.listDevices();
      if (res && res.devices) {
        setScannerDevices(res.devices);
        if (res.devices.length > 0 && !selectedScannerId) {
          const samsung = res.devices.find(d => d.name && d.name.toLowerCase().includes('samsung'));
          setSelectedScannerId(samsung ? samsung.id : res.devices[0].id);
        }
      }
    } catch (e) {
      console.warn('Error fetching scanners in settings:', e);
    }
  };

  useEffect(() => {
    if (activeTab === 'scanner') {
      loadScannerDevices();
    }
  }, [activeTab]);

  const handleTestScan = async () => {
    setIsTestingScan(true);
    setScannerStatusMsg('Communicating with scanner (Samsung SCX-3401)...');
    setTestScanResult(null);
    try {
      const result = await api.scanner.scanPage({
        deviceId: selectedScannerId,
        dpi: Number(scannerTestDpi),
        colorMode: scannerTestColor,
        transactionType: 'PURCHASE',
        dcNo: 'TEST_SETTINGS',
        allowMock: true
      });
      if (result && result.success) {
        setTestScanResult(result);
        setScannerStatusMsg(result.isMock ? 'Simulated scan completed (No physical scanner detected).' : 'Scan acquired from Samsung SCX-3401 successfully!');
      } else {
        setScannerStatusMsg(result?.error || 'Scan failed. Check USB cable and drivers.');
      }
    } catch (err) {
      setScannerStatusMsg('Error: ' + err.message);
    } finally {
      setIsTestingScan(false);
    }
  };

  return (
    <div className={`d-flex flex-column gap-3 animate-fade-in settings-container overflow-y-auto h-100 pb-5${isAdmin ? '' : ' settings-operator-view'}`} style={{ maxHeight: 'calc(100vh - 80px)' }}>
      {/* Operators: hide edit/delete controls (view + select only) */}
      {!isAdmin && (
        <style>{`.settings-operator-view .btn-link.text-danger,
.settings-operator-view .btn.text-danger.border-danger,
.settings-operator-view button[onclick*="Delete"] { display: none !important; }`}</style>
      )}
      {/* Sub-Tab Navigation Bar */}
      <div 
        className="d-flex gap-1.5 flex-wrap bg-white p-1.5 border rounded-3 shadow-sm mb-2" 
        style={{ borderColor: 'var(--line-strong)', position: 'sticky', top: 0, zIndex: 100 }}
      >
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              className={`btn btn-sm px-3 py-1.5 fw-bold transition-all ${
                isActive 
                  ? 'btn-dark bg-dark text-white shadow-sm' 
                  : 'btn-light text-secondary bg-transparent border-0'
              }`}
              style={{ 
                fontSize: '0.82rem', 
                borderRadius: '6px',
                letterSpacing: '0.01em',
                transition: 'all 0.15s ease-in-out'
              }}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {msg && (
        <div
          className={`alert ${/^(error|failed)/i.test(msg) ? 'alert-danger' : 'alert-success'} alert-dismissible fade show py-2 px-3 mb-2 shadow-sm`}
          role="alert"
          style={{ fontSize: '0.85rem' }}
        >
          <strong>Notice:</strong> {msg}
          <button type="button" className="btn-close py-2" onClick={() => setMsg('')}></button>
        </div>
      )}

      {/* TAB 0A: Rice Mill Masters */}
      {activeTab === 'rice_masters' && (
        <div className="row g-3">
          {/* Centers Master */}
          <div className="col-12 col-md-6 col-lg-4">
            <div className="card h-100 shadow-sm border-0 bg-white" style={{ borderRadius: '8px', border: '1px solid var(--line)' }}>
              <div className="card-header border-0 py-2.5 px-3 d-flex justify-content-between align-items-center bg-light">
                <span className="fw-bold text-success" style={{ fontSize: '0.88rem' }}>🌾 Centers Master ({riceCenters.length})</span>
                <span className="badge bg-success bg-opacity-10 text-success" style={{ fontSize: '0.68rem' }}>Active</span>
              </div>
              <div className="card-body p-3 d-flex flex-column gap-2">
                <form onSubmit={handleAddCenter} className="d-flex gap-2 mb-2">
                  <input 
                    type="text" 
                    className="form-control form-control-sm" 
                    value={newCenterName} 
                    onChange={e => setNewCenterName(e.target.value)} 
                    required 
                  />
                  <button type="submit" className="btn btn-sm btn-success px-3 fw-bold">+</button>
                </form>
                <div className="overflow-y-auto" style={{ maxHeight: '240px' }}>
                  <ul className="list-group list-group-flush small">
                    {riceCenters.map(c => (
                      <li key={c.id} className="list-group-item d-flex justify-content-between align-items-center py-1.5 px-0">
                        <span className="fw-semibold">{c.name}</span>
                        <button type="button" onClick={() => handleDeleteCenter(c.id)} className="btn btn-sm btn-link text-danger p-0 text-decoration-none">
                          &times; Delete
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          </div>

          {/* Materials Master */}
          <div className="col-12 col-md-6 col-lg-4">
            <div className="card h-100 shadow-sm border-0 bg-white" style={{ borderRadius: '8px', border: '1px solid var(--line)' }}>
              <div className="card-header border-0 py-2.5 px-3 d-flex justify-content-between align-items-center bg-light">
                <span className="fw-bold text-primary" style={{ fontSize: '0.88rem' }}>📦 Materials Master ({riceMaterials.length})</span>
                <span className="badge bg-primary bg-opacity-10 text-primary" style={{ fontSize: '0.68rem' }}>Active</span>
              </div>
              <div className="card-body p-3 d-flex flex-column gap-2">
                <form onSubmit={handleAddMaterial} className="d-flex gap-2 mb-2">
                  <input 
                    type="text" 
                    className="form-control form-control-sm" 
                    value={newMaterialName} 
                    onChange={e => setNewMaterialName(e.target.value)} 
                    required 
                  />
                  <button type="submit" className="btn btn-sm btn-primary px-3 fw-bold">+</button>
                </form>
                <div className="overflow-y-auto" style={{ maxHeight: '240px' }}>
                  <ul className="list-group list-group-flush small">
                    {riceMaterials.map(m => (
                      <li key={m.id} className="list-group-item d-flex justify-content-between align-items-center py-1.5 px-0">
                        <span className="fw-semibold">{m.name}</span>
                        <button type="button" onClick={() => handleDeleteMaterial(m.id)} className="btn btn-sm btn-link text-danger p-0 text-decoration-none">
                          &times; Delete
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          </div>

          {/* Villages Master */}
          <div className="col-12 col-md-6 col-lg-4">
            <div className="card h-100 shadow-sm border-0 bg-white" style={{ borderRadius: '8px', border: '1px solid var(--line)' }}>
              <div className="card-header border-0 py-2.5 px-3 d-flex justify-content-between align-items-center bg-light">
                <span className="fw-bold text-dark" style={{ fontSize: '0.88rem' }}>📍 Villages / Mandis ({riceVillages.length})</span>
                <span className="badge bg-dark bg-opacity-10 text-dark" style={{ fontSize: '0.68rem' }}>Auto-Suggest</span>
              </div>
              <div className="card-body p-3 d-flex flex-column gap-2">
                <form onSubmit={handleAddVillage} className="d-flex gap-2 mb-2">
                  <input 
                    type="text" 
                    className="form-control form-control-sm" 
                    value={newVillageName} 
                    onChange={e => setNewVillageName(e.target.value)} 
                    required 
                  />
                  <button type="submit" className="btn btn-sm btn-dark px-3 fw-bold">+</button>
                </form>
                <div className="overflow-y-auto" style={{ maxHeight: '240px' }}>
                  <ul className="list-group list-group-flush small">
                    {riceVillages.map(v => (
                      <li key={v.id} className="list-group-item d-flex justify-content-between align-items-center py-1.5 px-0">
                        <span className="fw-semibold">{v.name}</span>
                        <button type="button" onClick={() => handleDeleteVillage(v.id)} className="btn btn-sm btn-link text-danger p-0 text-decoration-none">
                          &times; Delete
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          </div>

          {/* Godowns Master + Hamali Names Master */}
          {[
            { title: '🏬 Godowns', list: riceGodowns, value: newGodownName, setValue: setNewGodownName, onAdd: handleAddGodown, label: 'Godown', placeholder: 'e.g. GODOWN 3' },
            { title: '👷 Hamali Names', list: riceHamaliNames, value: newHamaliName, setValue: setNewHamaliName, onAdd: handleAddHamaliName, label: 'Hamali name', placeholder: 'e.g. RAMU TEAM' }
          ].map(m => (
            <div key={m.title} className="col-12 col-md-6 col-lg-4">
              <div className="card h-100 shadow-sm border-0 bg-white" style={{ borderRadius: '8px', border: '1px solid var(--line)' }}>
                <div className="card-header border-0 py-2.5 px-3 d-flex justify-content-between align-items-center bg-light">
                  <span className="fw-bold text-dark" style={{ fontSize: '0.88rem' }}>{m.title} ({m.list.length})</span>
                  <span className="badge bg-dark bg-opacity-10 text-dark" style={{ fontSize: '0.68rem' }}>Dropdown</span>
                </div>
                <div className="card-body p-3 d-flex flex-column gap-2">
                  <form onSubmit={m.onAdd} className="d-flex gap-2 mb-2">
                    <input
                      type="text"
                      className="form-control form-control-sm text-uppercase"
                      placeholder={m.placeholder}
                      value={m.value}
                      onChange={e => m.setValue(e.target.value)}
                      required
                    />
                    <button type="submit" className="btn btn-sm btn-dark px-3 fw-bold">+</button>
                  </form>
                  <div className="overflow-y-auto" style={{ maxHeight: '240px' }}>
                    <ul className="list-group list-group-flush small">
                      {m.list.map(item => (
                        <li key={item.id} className="list-group-item d-flex justify-content-between align-items-center py-1.5 px-0">
                          <span className="fw-semibold">{item.name}</span>
                          <button type="button" onClick={() => handleDeleteSimpleMaster(item.id, m.label)} className="btn btn-sm btn-link text-danger p-0 text-decoration-none">
                            &times; Delete
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          ))}

          {/* Suppliers / Farmers Directory */}
          <div className="col-12 col-md-6">
            <div className="card h-100 shadow-sm border-0 bg-white" style={{ borderRadius: '8px', border: '1px solid var(--line)' }}>
              <div className="card-header border-0 py-2.5 px-3 d-flex justify-content-between align-items-center bg-light">
                <span className="fw-bold text-success" style={{ fontSize: '0.88rem' }}>👨‍🌾 Suppliers & Farmers Directory ({riceSuppliers.length})</span>
              </div>
              <div className="card-body p-3">
                <form onSubmit={handleAddSupplier} className="row g-2 mb-3">
                  <div className="col-4">
                    <input 
                      type="text" 
                      className="form-control form-control-sm" 
                      value={newSupplier.name} 
                      onChange={e => setNewSupplier({ ...newSupplier, name: e.target.value })} 
                      required 
                    />
                  </div>
                  <div className="col-4">
                    <input 
                      type="text" 
                      className="form-control form-control-sm" 
                      value={newSupplier.phone} 
                      onChange={e => setNewSupplier({ ...newSupplier, phone: e.target.value })} 
                    />
                  </div>
                  <div className="col-3">
                    <input 
                      type="text" 
                      className="form-control form-control-sm" 
                      value={newSupplier.address} 
                      onChange={e => setNewSupplier({ ...newSupplier, address: e.target.value })} 
                    />
                  </div>
                  <div className="col-1">
                    <button type="submit" className="btn btn-sm btn-success w-100 fw-bold">+</button>
                  </div>
                </form>
                <div className="overflow-y-auto" style={{ maxHeight: '200px' }}>
                  <table className="table table-sm table-hover align-middle mb-0" style={{ fontSize: '12px' }}>
                    <thead className="table-light">
                      <tr><th>Name</th><th>Phone</th><th>Village</th><th></th></tr>
                    </thead>
                    <tbody>
                      {riceSuppliers.map(s => (
                        <tr key={s.id}>
                          <td className="fw-bold">{s.name}</td>
                          <td>{s.phone || '-'}</td>
                          <td>{s.address || '-'}</td>
                          <td className="text-end">
                            <button type="button" onClick={() => handleDeleteSupplier(s.id)} className="btn btn-sm btn-link text-danger p-0 text-decoration-none">&times;</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>

          {/* Parties & Buyers Directory */}
          <div className="col-12 col-md-6">
            <div className="card h-100 shadow-sm border-0 bg-white" style={{ borderRadius: '8px', border: '1px solid var(--line)' }}>
              <div className="card-header border-0 py-2.5 px-3 d-flex justify-content-between align-items-center bg-light">
                <span className="fw-bold text-primary" style={{ fontSize: '0.88rem' }}>🏢 Parties & Buyers Directory ({riceParties.length})</span>
              </div>
              <div className="card-body p-3">
                <form onSubmit={handleAddParty} className="row g-2 mb-3">
                  <div className="col-4">
                    <input 
                      type="text" 
                      className="form-control form-control-sm" 
                      value={newParty.name} 
                      onChange={e => setNewParty({ ...newParty, name: e.target.value })} 
                      required 
                    />
                  </div>
                  <div className="col-4">
                    <input 
                      type="text" 
                      className="form-control form-control-sm" 
                      value={newParty.phone} 
                      onChange={e => setNewParty({ ...newParty, phone: e.target.value })} 
                    />
                  </div>
                  <div className="col-3">
                    <input 
                      type="text" 
                      className="form-control form-control-sm" 
                      value={newParty.address} 
                      onChange={e => setNewParty({ ...newParty, address: e.target.value })} 
                    />
                  </div>
                  <div className="col-1">
                    <button type="submit" className="btn btn-sm btn-primary w-100 fw-bold">+</button>
                  </div>
                </form>
                <div className="overflow-y-auto" style={{ maxHeight: '200px' }}>
                  <table className="table table-sm table-hover align-middle mb-0" style={{ fontSize: '12px' }}>
                    <thead className="table-light">
                      <tr><th>Party Name</th><th>Phone</th><th>City / GSTIN</th><th></th></tr>
                    </thead>
                    <tbody>
                      {riceParties.map(p => (
                        <tr key={p.id}>
                          <td className="fw-bold">{p.name}</td>
                          <td>{p.phone || '-'}</td>
                          <td>{p.address || '-'}</td>
                          <td className="text-end">
                            <button type="button" onClick={() => handleDeleteParty(p.id)} className="btn btn-sm btn-link text-danger p-0 text-decoration-none">&times;</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 0B: Rice Mill Profile & Operational Defaults */}
      {activeTab === 'rice_defaults' && (
        <div className="row g-3">
          <div className="col-12 col-md-7">
            <div className="card h-100 shadow-sm border-0 bg-white p-3" style={{ borderRadius: '8px', border: '1px solid var(--line)' }}>
              <div className="fw-bold text-dark border-bottom pb-2 mb-3">🏢 Rice Mill Profile & Challan Header</div>
              <form onSubmit={handleSaveRiceSettings}>
                <div className="mb-2">
                  <label className="form-label small fw-bold text-secondary mb-1">RICE MILL NAME *</label>
                  <input 
                    type="text" 
                    className="form-control form-control-sm fw-bold" 
                    value={riceSettings.mill_name || ''} 
                    onChange={e => setRiceSettings({ ...riceSettings, mill_name: e.target.value })} 
                    required 
                  />
                </div>
                <div className="mb-2">
                  <label className="form-label small fw-bold text-secondary mb-1">TAGLINE / SUBTITLE</label>
                  <input 
                    type="text" 
                    className="form-control form-control-sm" 
                    value={riceSettings.mill_tagline || ''} 
                    onChange={e => setRiceSettings({ ...riceSettings, mill_tagline: e.target.value })} 
                  />
                </div>
                <div className="mb-2">
                  <label className="form-label small fw-bold text-secondary mb-1">MILL ADDRESS / LOCATION</label>
                  <input 
                    type="text" 
                    className="form-control form-control-sm" 
                    value={riceSettings.mill_address || ''} 
                    onChange={e => setRiceSettings({ ...riceSettings, mill_address: e.target.value })} 
                  />
                </div>
                <div className="row g-2 mb-3">
                  <div className="col-md-6">
                    <label className="form-label small fw-bold text-secondary mb-1">PHONE NUMBER</label>
                    <input 
                      type="text" 
                      className="form-control form-control-sm" 
                      value={riceSettings.mill_phone || ''} 
                      onChange={e => setRiceSettings({ ...riceSettings, mill_phone: e.target.value })} 
                    />
                  </div>
                  <div className="col-md-6">
                    <label className="form-label small fw-bold text-secondary mb-1">GSTIN</label>
                    <input 
                      type="text" 
                      className="form-control form-control-sm text-uppercase" 
                      value={riceSettings.mill_gstin || ''} 
                      onChange={e => setRiceSettings({ ...riceSettings, mill_gstin: e.target.value })} 
                    />
                  </div>
                </div>
                <div className="mb-3">
                  <label className="form-label small fw-bold text-secondary mb-1">LICENSE EXPIRY DATE</label>
                  <input 
                    type="text" 
                    className="form-control form-control-sm" 
                    value={riceSettings.license_expiry || '12-02-2027'} 
                    onChange={e => setRiceSettings({ ...riceSettings, license_expiry: e.target.value })} 
                  />
                </div>
                <button type="submit" className="btn btn-sm btn-success px-4 fw-bold">💾 Save Mill Profile</button>
              </form>
            </div>
          </div>

          <div className="col-12 col-md-5">
            <div className="card h-100 shadow-sm border-0 bg-white p-3" style={{ borderRadius: '8px', border: '1px solid var(--line)' }}>
              <div className="fw-bold text-dark border-bottom pb-2 mb-3">⚙️ Rice Mill Operational Defaults</div>
              <form onSubmit={handleSaveRiceSettings}>
                <div className="mb-3">
                  <label className="form-label small fw-bold text-secondary mb-1">DEFAULT GUNNY BAG TARE (KG / BAG)</label>
                  <input 
                    type="number" 
                    step="any"
                    className="form-control form-control-sm fw-bold" 
                    value={riceSettings.default_bag_tare_wt || '0.58'} 
                    onChange={e => setRiceSettings({ ...riceSettings, default_bag_tare_wt: e.target.value })} 
                  />
                  <span className="small text-muted">Standard jute / HDPE bag tare weight deducted automatically in sales.</span>
                </div>
                <div className="mb-3">
                  <label className="form-label small fw-bold text-secondary mb-1">DEFAULT HAMALI CHARGE (₹ / BAG)</label>
                  <input 
                    type="number" 
                    step="any"
                    className="form-control form-control-sm fw-bold" 
                    value={riceSettings.default_hamali_rate || '10'} 
                    onChange={e => setRiceSettings({ ...riceSettings, default_hamali_rate: e.target.value })} 
                  />
                </div>
                <div className="mb-3">
                  <label className="form-label small fw-bold text-secondary mb-1">STANDARD MOISTURE LIMIT (%)</label>
                  <input 
                    type="number" 
                    step="any"
                    className="form-control form-control-sm fw-bold" 
                    value={riceSettings.default_moisture_limit || '17'} 
                    onChange={e => setRiceSettings({ ...riceSettings, default_moisture_limit: e.target.value })} 
                  />
                </div>
                <button type="submit" className="btn btn-sm btn-primary px-4 fw-bold">💾 Save Operational Defaults</button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* TAB 1: Communication (Enterprise Side-by-Side Card Layout) */}
      {activeTab === 'comm' && (
        <div className="row g-3">
          {/* Card 1: Serial Port */}
          <div className="col-12 col-md-4">
            <div className="card h-100 shadow-sm border-0" style={{ borderRadius: '8px', overflow: 'hidden', background: '#ffffff', border: '1px solid var(--line)' }}>
              <div className="card-header border-0 py-2.5 px-3 d-flex justify-content-between align-items-center" style={{ backgroundColor: 'var(--surface-2)', borderBottom: '1.5px solid var(--line-soft)' }}>
                <span className="fw-bold" style={{ color: 'var(--ink)', fontSize: '0.88rem' }}>🔌 Serial Port</span>
                <span className="badge bg-primary-subtle text-primary border border-primary-subtle" style={{ fontSize: '0.68rem' }}>Primary</span>
              </div>
              <div className="card-body p-3 d-flex flex-column gap-3">
                <div>
                  <label className="form-label fw-semibold text-secondary mb-1" style={{ fontSize: '0.78rem' }}>Connection Type</label>
                  <select className="form-select form-select-sm border-secondary-subtle" value={commSettings.scaleType} onChange={(e) => setCommSettings({ ...commSettings, scaleType: e.target.value })}>
                    <option value="serial">🔌 Serial Port</option>
                    <option value="network">🌐 Network IP Scale</option>
                  </select>
                </div>

                {commSettings.scaleType === 'network' ? (
                  <div>
                    <label className="form-label fw-semibold text-secondary mb-1" style={{ fontSize: '0.78rem' }}>IP Address / URL</label>
                    <input type="text" className="form-control form-control-sm border-secondary-subtle" value={commSettings.scaleIp} onChange={(e) => setCommSettings({ ...commSettings, scaleIp: e.target.value })} />
                  </div>
                ) : (
                  <>
                    <div>
                      <div className="d-flex justify-content-between align-items-center mb-1">
                        <label className="form-label fw-semibold text-secondary mb-0" style={{ fontSize: '0.78rem' }}>Port Name</label>
                        <button 
                          type="button" 
                          onClick={refreshSerialPorts} 
                          className="btn btn-link btn-sm p-0 text-decoration-none text-primary" 
                          style={{ fontSize: '0.72rem' }}
                          title="Scan & Refresh COM Ports"
                        >
                          🔄 Refresh Ports
                        </button>
                      </div>
                      <select className="form-select form-select-sm border-secondary-subtle fw-semibold" value={commSettings.comPort} onChange={(e) => setCommSettings({ ...commSettings, comPort: e.target.value })}>
                        {availablePorts.length === 0 && !commSettings.comPort ? (
                          <option value="">No Ports Detected</option>
                        ) : (
                          <>
                            {commSettings.comPort && !availablePorts.includes(commSettings.comPort) && (
                              <option value={commSettings.comPort}>{commSettings.comPort} (Not Detected)</option>
                            )}
                            {availablePorts.map((port) => (
                              <option key={port} value={port}>🟢 {port} (Available)</option>
                            ))}
                          </>
                        )}
                      </select>
                    </div>
                    <div>
                      <label className="form-label fw-semibold text-secondary mb-1" style={{ fontSize: '0.78rem' }}>Baud Rate</label>
                      <select className="form-select form-select-sm border-secondary-subtle" value={commSettings.baudRate} onChange={(e) => setCommSettings({ ...commSettings, baudRate: e.target.value })}>
                        {BAUD_RATES.map((b) => <option key={b} value={b}>{b}</option>)}
                      </select>
                    </div>
                  </>
                )}

                <div>
                  <label className="form-label fw-semibold text-secondary mb-1" style={{ fontSize: '0.78rem' }}>Indicator Brand / Protocol</label>
                  <select className="form-select form-select-sm border-secondary-subtle" value={commSettings.company || 'Weitex'} onChange={(e) => setCommSettings({ ...commSettings, company: e.target.value })}>
                    {INDICATOR_PROTOCOLS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                  </select>
                </div>
                <div className="mt-auto pt-2">
                  <button className="btn btn-sm btn-primary w-100 fw-semibold py-1.5" onClick={handleSaveSerialSettings}>
                    💾 Save Serial Port
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Card 4: Cloud Sync & Company ID Settings */}
          <div className="col-12 col-md-4">
            <div className="card h-100 shadow-sm border-0" style={{ borderRadius: '8px', overflow: 'hidden', background: '#ffffff', border: '1px solid var(--line)' }}>
              <div className="card-header border-0 py-2.5 px-3 d-flex justify-content-between align-items-center" style={{ backgroundColor: 'var(--surface-2)', borderBottom: '1.5px solid var(--line-soft)' }}>
                <span className="fw-bold" style={{ color: 'var(--ink)', fontSize: '0.88rem' }}>☁️ Cloud Sync & Endpoints</span>
                <span className="badge bg-success-subtle text-success border border-success-subtle" style={{ fontSize: '0.68rem' }}>Active Endpoints</span>
              </div>
              <div className="card-body p-3 d-flex flex-column gap-2" style={{ fontSize: '0.8rem' }}>
                {isCompanyIdSaved ? (
                  <div className="alert alert-success d-flex flex-column align-items-center text-center p-3 mb-2" style={{ borderRadius: '6px' }}>
                    <span style={{ fontSize: '2rem' }}>🔒</span>
                    <h6 className="fw-bold mt-2 mb-1">Configuration Locked</h6>
                    <p className="text-secondary mb-0" style={{ fontSize: '0.75rem' }}>
                      Company ID and sync endpoints have been configured and locked.
                    </p>
                    <div className="mt-3 p-2 bg-light border w-100 rounded text-start">
                      <strong>Company ID:</strong> {syncSettings.companyId}
                    </div>

                    {!showUnlock ? (
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-secondary fw-semibold mt-3"
                        onClick={() => setShowUnlock(true)}
                      >
                        🔓 Unlock Configuration
                      </button>
                    ) : (
                      <div className="w-100 mt-3 text-start">
                        <label className="form-label fw-semibold text-secondary mb-1" style={{ fontSize: '0.75rem' }}>
                          Software Owner Password
                        </label>
                        <input
                          type="password"
                          className="form-control form-control-sm border-secondary-subtle"
                          value={unlockPassword}
                          onChange={(e) => setUnlockPassword(e.target.value)}
                          onKeyDown={(e) => { if (e.key === 'Enter') handleUnlockSyncSettings(); }}
                          autoComplete="off"
                          autoFocus
                        />
                        <div className="d-flex gap-2 mt-2">
                          <button
                            type="button"
                            className="btn btn-sm btn-warning fw-semibold flex-grow-1"
                            onClick={handleUnlockSyncSettings}
                          >
                            Confirm Unlock
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-secondary fw-semibold"
                            onClick={() => { setShowUnlock(false); setUnlockPassword(''); }}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    <div>
                      <label className="form-label fw-semibold text-secondary mb-1" style={{ fontSize: '0.75rem' }}>Company ID</label>
                      <input 
                        type="text" 
                        className="form-control form-control-sm border-secondary-subtle fw-bold" 
                        value={syncSettings.companyId} 
                        onChange={(e) => setSyncSettings({ ...syncSettings, companyId: e.target.value })} 
                      />
                    </div>
                    <div>
                      <label className="form-label fw-semibold text-secondary mb-1" style={{ fontSize: '0.75rem' }}>Purchase (Paddy Inward) Push Endpoint</label>
                      <input 
                        type="text" 
                        className="form-control form-control-sm border-secondary-subtle" 
                        value={syncSettings.boulderSyncUrl} 
                        onChange={(e) => setSyncSettings({ ...syncSettings, boulderSyncUrl: e.target.value })} 
                      />
                    </div>
                    <div>
                      <label className="form-label fw-semibold text-secondary mb-1" style={{ fontSize: '0.75rem' }}>Sales (Rice Outward) Push Endpoint</label>
                      <input 
                        type="text" 
                        className="form-control form-control-sm border-secondary-subtle" 
                        value={syncSettings.salesSyncUrl} 
                        onChange={(e) => setSyncSettings({ ...syncSettings, salesSyncUrl: e.target.value })} 
                      />
                    </div>
                    <div>
                      <label className="form-label fw-semibold text-secondary mb-1" style={{ fontSize: '0.75rem' }}>Others (Commercial) Push Endpoint</label>
                      <input 
                        type="text" 
                        className="form-control form-control-sm border-secondary-subtle" 
                        value={syncSettings.yardSyncUrl} 
                        onChange={(e) => setSyncSettings({ ...syncSettings, yardSyncUrl: e.target.value })} 
                      />
                    </div>
                    <div>
                      <label className="form-label fw-semibold text-secondary mb-1" style={{ fontSize: '0.75rem' }}>Master Pending Pull Endpoint</label>
                      <input 
                        type="text" 
                        className="form-control form-control-sm border-secondary-subtle" 
                        value={syncSettings.masterSyncUrl} 
                        onChange={(e) => setSyncSettings({ ...syncSettings, masterSyncUrl: e.target.value })} 
                      />
                    </div>
                  </>
                )}
                <div className="mt-auto pt-2 d-flex flex-column gap-1.5">
                  {!isCompanyIdSaved && (
                    <button className="btn btn-sm btn-success w-100 fw-semibold py-1.5" onClick={handleSaveSyncSettings}>
                      💾 Save Cloud Sync Settings
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Clearing (Enterprise Side-by-Side Card Layout) */}
      {activeTab === 'clearing' && (
        <div className="row g-3">
          {/* Card 1: Memory Clear */}
          <div className="col-12 col-md-6">
            <div className="card h-100 shadow-sm border-0" style={{ borderRadius: '8px', overflow: 'hidden', background: '#ffffff', border: '1px solid var(--line)' }}>
              <div className="card-header border-0 py-2.5 px-3 d-flex justify-content-between align-items-center" style={{ backgroundColor: 'var(--surface-2)', borderBottom: '1.5px solid var(--line-soft)' }}>
                <span className="fw-bold text-danger" style={{ fontSize: '0.88rem' }}>🗑️ Memory Clear</span>
                <span className="badge bg-danger-subtle text-danger border border-danger-subtle fw-semibold" style={{ fontSize: '0.68rem' }}>Admin Only</span>
              </div>
              <form onSubmit={handleClearSelectedTable} className="card-body p-3 d-flex flex-column gap-3">
                <div>
                  <label className="form-label fw-semibold text-secondary mb-1" style={{ fontSize: '0.78rem' }}>Select Table</label>
                  <select 
                    className="form-select form-select-sm border-secondary-subtle"
                    value={clearTableSelected}
                    onChange={(e) => setClearTableSelected(e.target.value)}
                  >
                    <option value="purchase_weighments">Purchase Weighments (purchase_weighments)</option>
                    <option value="sales_weighments">Sales Weighments (sales_weighments)</option>
                    <option value="other_weighments">Other Weighments (other_weighments)</option>
                    <option value="rice_masters">Rice Mill Masters (rice_masters)</option>
                    <option value="sync_queue">Sync Queue (sync_queue)</option>
                    <option value="all">Reset All Tables</option>
                  </select>
                </div>
                <div>
                  <label className="form-label fw-semibold text-secondary mb-1" style={{ fontSize: '0.78rem' }}>Login Password</label>
                  <input 
                    type="password" 
                    className="form-control form-control-sm border-secondary-subtle" 
                    value={clearAdminPassword}
                    onChange={(e) => setClearAdminPassword(e.target.value)}
                    required
                  />
                </div>
                <div className="mt-auto pt-2">
                  <button type="submit" className="btn btn-sm btn-danger w-100 fw-semibold py-1.5" disabled={isClearing}>
                    {isClearing ? 'Clearing, please wait...' : '⚠️ Clear Selected Table'}
                  </button>
                </div>
              </form>
            </div>
          </div>

          {/* Card 2: PreTare Delete */}
          <div className="col-12 col-md-6">
            <div className="card h-100 shadow-sm border-0" style={{ borderRadius: '8px', overflow: 'hidden', background: '#ffffff', border: '1px solid var(--line)' }}>
              <div className="card-header border-0 py-2.5 px-3 d-flex justify-content-between align-items-center" style={{ backgroundColor: 'var(--surface-2)', borderBottom: '1.5px solid var(--line-soft)' }}>
                <span className="fw-bold" style={{ color: 'var(--ink)', fontSize: '0.88rem' }}>🔄 PreTare Delete</span>
                <span className="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle" style={{ fontSize: '0.68rem' }}>Purge Option</span>
              </div>
              <form onSubmit={handleSavePreTareSettings} className="card-body p-3 d-flex flex-column gap-3">
                <div>
                  <label className="form-label fw-semibold text-secondary mb-1" style={{ fontSize: '0.78rem' }}>Delete Purchase PreTare (1st Weighment)?</label>
                  <select 
                    className="form-select form-select-sm border-secondary-subtle"
                    value={deletePurchasePretare}
                    onChange={(e) => setDeletePurchasePretare(e.target.value)}
                  >
                    <option value="NO">NO</option>
                    <option value="YES">YES</option>
                  </select>
                </div>
                <div>
                  <label className="form-label fw-semibold text-secondary mb-1" style={{ fontSize: '0.78rem' }}>Delete Sales PreTare (1st Weighment)?</label>
                  <select 
                    className="form-select form-select-sm border-secondary-subtle"
                    value={deleteSalesPretare}
                    onChange={(e) => setDeleteSalesPretare(e.target.value)}
                  >
                    <option value="NO">NO</option>
                    <option value="YES">YES</option>
                  </select>
                </div>
                <div className="mt-auto pt-2">
                  <button type="submit" className="btn btn-sm btn-primary w-100 fw-semibold py-1.5" disabled={isPurgingPreTare}>
                    {isPurgingPreTare ? 'Purging, please wait...' : '💾 Save PreTare Settings'}
                  </button>
                </div>
              </form>
            </div>
          </div>

          {/* Card 3: Auto Data Cleanup & Retention (Daily 1-Day Purge) */}
          <div className="col-12">
            <div className="card shadow-sm border-0" style={{ borderRadius: '8px', overflow: 'hidden', background: '#ffffff', border: '1px solid var(--line)' }}>
              <div className="card-header border-0 py-2.5 px-3 d-flex justify-content-between align-items-center flex-wrap gap-2" style={{ backgroundColor: 'var(--surface-2)', borderBottom: '1.5px solid var(--line-soft)' }}>
                <div className="d-flex align-items-center gap-2">
                  <span className="fw-bold" style={{ color: 'var(--ink)', fontSize: '0.88rem' }}>⚡ Auto Data Cleanup &amp; Retention</span>
                  <span className={`badge ${autoCleanupEnabled ? 'bg-success-subtle text-success border border-success-subtle' : 'bg-secondary-subtle text-secondary border border-secondary-subtle'} fw-semibold`} style={{ fontSize: '0.68rem' }}>
                    {autoCleanupEnabled ? 'Active (Every 24 Hours)' : 'Disabled'}
                  </span>
                </div>
                <span className="badge bg-primary-subtle text-primary border border-primary-subtle fw-normal" style={{ fontSize: '0.70rem' }}>
                  🔒 Unsynced &amp; Today&apos;s Active Weighments are Never Deleted
                </span>
              </div>

              <div className="card-body p-3">
                <div className="row g-3">
                  {/* Left Form Controls */}
                  <div className="col-12 col-lg-7 d-flex flex-column gap-3 border-end-lg pe-lg-4">
                    <div className="d-flex justify-content-between align-items-center bg-light p-2.5 rounded-2 border">
                      <div>
                        <div className="fw-bold text-dark" style={{ fontSize: '0.82rem' }}>Automated Daily Data Cleanup</div>
                        <div className="text-secondary" style={{ fontSize: '0.72rem' }}>
                          Automatically purges fully synced records older than the retention threshold.
                        </div>
                      </div>
                      <div className="form-check form-switch m-0">
                        <input
                          className="form-check-input"
                          type="checkbox"
                          role="switch"
                          id="autoCleanupSwitch"
                          checked={autoCleanupEnabled}
                          onChange={(e) => setAutoCleanupEnabled(e.target.checked)}
                          style={{ cursor: 'pointer', transform: 'scale(1.2)' }}
                        />
                      </div>
                    </div>

                    <div className="row g-2">
                      <div className="col-12 col-sm-6">
                        <label className="form-label fw-semibold text-secondary mb-1" style={{ fontSize: '0.78rem' }}>Retention Period</label>
                        <select
                          className="form-select form-select-sm border-secondary-subtle fw-semibold"
                          value={autoCleanupDays}
                          onChange={(e) => setAutoCleanupDays(Number(e.target.value))}
                        >
                          <option value="1">1 Day (24 Hours) — Default</option>
                          <option value="2">2 Days</option>
                          <option value="7">7 Days</option>
                          <option value="30">30 Days</option>
                        </select>
                      </div>

                      <div className="col-12 col-sm-6">
                        <label className="form-label fw-semibold text-secondary mb-1" style={{ fontSize: '0.78rem' }}>Cleanup Scope</label>
                        <select
                          className="form-select form-select-sm border-secondary-subtle fw-semibold"
                          value={autoCleanupTables}
                          onChange={(e) => setAutoCleanupTables(e.target.value)}
                        >
                          <option value="all">All Weighment Tables (Default)</option>
                          <option value="purchase_weighments">Purchase</option>
                          <option value="sales_weighments">Sales</option>
                          <option value="other_weighments">Others</option>
                          <option value="production_weighments">Production</option>
                        </select>
                      </div>
                    </div>

                    <div className="d-flex gap-2 pt-1">
                      <button
                        type="button"
                        className="btn btn-sm btn-dark fw-bold px-3 py-1.5"
                        onClick={handleSaveAutoCleanupPolicy}
                      >
                        💾 Save Policy
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-danger fw-semibold px-3 py-1.5"
                        onClick={handleManualPurgeNow}
                        disabled={isPurgingManual}
                      >
                        {isPurgingManual ? 'Cleaning...' : '🗑️ Clean Records Older Than Retention Period Now'}
                      </button>
                    </div>
                  </div>

                  {/* Right Telemetry & Status Panel */}
                  <div className="col-12 col-lg-5 ps-lg-3">
                    <div className="border rounded-2 p-3 bg-light h-100 d-flex flex-column justify-content-between">
                      <div>
                        <div className="fw-bold text-secondary mb-2" style={{ fontSize: '0.75rem', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                          Cleanup Telemetry &amp; Storage
                        </div>
                        <div className="d-flex justify-content-between align-items-center py-1 border-bottom" style={{ fontSize: '0.78rem' }}>
                          <span className="text-secondary">Last Execution:</span>
                          <span className="fw-semibold text-dark">
                            {lastCleanupInfo?.lastRun ? new Date(lastCleanupInfo.lastRun).toLocaleString() : 'Pending Next Schedule'}
                          </span>
                        </div>
                        <div className="d-flex justify-content-between align-items-center py-1 border-bottom" style={{ fontSize: '0.78rem' }}>
                          <span className="text-secondary">Records Removed:</span>
                          <span className="fw-bold text-danger">
                            {lastCleanupInfo?.lastResult?.totalDeleted ?? 0} records
                          </span>
                        </div>
                        <div className="d-flex justify-content-between align-items-center py-1 border-bottom" style={{ fontSize: '0.78rem' }}>
                          <span className="text-secondary">Storage Reclaimed:</span>
                          <span className="fw-bold text-success">
                            {lastCleanupInfo?.lastResult?.reclaimedFormatted || '0.0 MB'}
                          </span>
                        </div>
                        <div className="d-flex justify-content-between align-items-center py-1" style={{ fontSize: '0.78rem' }}>
                          <span className="text-secondary">Current Status:</span>
                          <span className="fw-semibold text-primary" style={{ fontSize: '0.74rem' }}>
                            {cleanupStatusText}
                          </span>
                        </div>
                      </div>

                      <div className="mt-3 p-2 bg-white border rounded text-secondary" style={{ fontSize: '0.70rem', lineHeight: '1.4' }}>
                        💡 <b>Safety Guarantee:</b> Records are only deleted if they have successfully synchronized with the cloud server (<code>sync_status = 1</code>) and are not pending in <code>sync_queue</code>.
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: Printer Setting (Hardware & Template Configuration) */}
      {activeTab === 'printer' && (
        <div className="d-flex flex-column gap-3">
          {/* Hardware Printer Setup Card (Collapsible) */}
          <div className="card p-3 border-0 shadow-sm" style={{ backgroundColor: '#ffffff', borderRadius: '8px', border: '1px solid var(--line)' }}>
            <div className="d-flex justify-content-between align-items-center flex-wrap gap-2">
              <div className="d-flex align-items-center gap-2 flex-wrap">
                <h6 className="fw-bold text-dark m-0 d-flex align-items-center gap-2">
                  <span>🖨️</span> Hardware Printer Setup
                </h6>
                <span className="badge bg-dark text-white px-2 py-1" style={{ fontSize: '0.72rem' }}>
                  {hardwarePrinterConfig.printerName || 'Windows Default'}
                </span>
                <span className="badge bg-secondary-subtle text-secondary border border-secondary-subtle px-2 py-1" style={{ fontSize: '0.72rem' }}>
                  {hardwarePrinterConfig.mode === 'RAW_TEXT' ? '⚡ Raw ESC/P' : hardwarePrinterConfig.mode === 'HTML_DRIVER' ? '📄 HTML Driver' : '🖨️ Ask Each Time'}
                </span>
                <span className="badge bg-light text-dark border px-2 py-1" style={{ fontSize: '0.72rem' }}>
                  {hardwarePrinterConfig.copies} {hardwarePrinterConfig.copies > 1 ? 'Copies' : 'Copy'}
                </span>
              </div>
              <div className="d-flex align-items-center gap-2">
                <button 
                  type="button" 
                  className="btn btn-sm btn-outline-secondary fw-semibold py-1 px-2.5" 
                  style={{ fontSize: '0.75rem' }}
                  onClick={() => {
                    if (window.electronAPI && window.electronAPI.getPrinters) {
                      window.electronAPI.getPrinters().then(setPrintersList);
                    }
                  }}
                >
                  🔄 Refresh Printers
                </button>
                <button
                  type="button"
                  className={`btn btn-sm fw-bold py-1 px-3 ${isPrinterSetupOpen ? 'btn-secondary' : 'btn-primary'}`}
                  style={{ fontSize: '0.75rem' }}
                  onClick={() => setIsPrinterSetupOpen(!isPrinterSetupOpen)}
                >
                  {isPrinterSetupOpen ? '▲ Close Setup' : '⚙️ Configure Printer'}
                </button>
              </div>
            </div>

            {/* Collapsible Config Form */}
            {isPrinterSetupOpen && (
              <div className="border-top mt-3 pt-3">
                <div className="row g-3 align-items-end">
                  {/* Printer Device Selection */}
                  <div className="col-12 col-md-4">
                    <label className="form-label fw-semibold text-secondary mb-1" style={{ fontSize: '0.78rem' }}>Printer Name / Device</label>
                    <select 
                      className="form-select form-select-sm border-secondary-subtle fw-semibold"
                      value={hardwarePrinterConfig.printerName}
                      onChange={(e) => setHardwarePrinterConfig({ ...hardwarePrinterConfig, printerName: e.target.value })}
                    >
                      <option value="">-- Windows System Default Printer --</option>
                      {printersList.map((p, idx) => (
                        <option key={idx} value={p.name}>
                          {p.name} {p.isDefault ? '(Default)' : ''}
                        </option>
                      ))}
                      {printersList.length === 0 && (
                        <>
                          <option value="EPSON LQ-310">EPSON LQ-310 (DOT Matrix)</option>
                          <option value="EPSON LX-310">EPSON LX-310 (DOT Matrix)</option>
                          <option value="TVS MSP 250">TVS MSP 250 (DOT Matrix)</option>
                          <option value="POS-80">POS-80 (Thermal Printer)</option>
                        </>
                      )}
                    </select>
                  </div>

                  {/* Printing Mode */}
                  <div className="col-12 col-md-4">
                    <label className="form-label fw-semibold text-secondary mb-1" style={{ fontSize: '0.78rem' }}>Print Output Mode</label>
                    <select 
                      className="form-select form-select-sm border-secondary-subtle fw-bold"
                      value={hardwarePrinterConfig.mode}
                      onChange={(e) => setHardwarePrinterConfig({ ...hardwarePrinterConfig, mode: e.target.value })}
                    >
                      <option value="RAW_TEXT">⚡ Raw Text (ESC/P - DOT Matrix High Speed)</option>
                      <option value="HTML_DRIVER">📄 Silent HTML Driver Mode (Visual Graphics)</option>
                      <option value="DIALOG">🖨️ Ask Every Time (choose printer, paper &amp; copies)</option>
                    </select>
                  </div>

                  {/* Number of Copies */}
                  <div className="col-6 col-md-2">
                    <label className="form-label fw-semibold text-secondary mb-1" style={{ fontSize: '0.78rem' }}>Copies</label>
                    <select 
                      className="form-select form-select-sm border-secondary-subtle"
                      value={hardwarePrinterConfig.copies}
                      onChange={(e) => setHardwarePrinterConfig({ ...hardwarePrinterConfig, copies: Number(e.target.value) })}
                    >
                      <option value="1">1 Copy</option>
                      <option value="2">2 Copies (NCR Carbon)</option>
                      <option value="3">3 Copies (Triplicate)</option>
                    </select>
                  </div>

                  {/* Save Button */}
                  <div className="col-6 col-md-2 d-flex gap-1">
                    <button
                      type="button"
                      className="btn btn-sm btn-dark w-100 fw-bold py-1.5"
                      onClick={handleSaveHardwarePrinter}
                    >
                      💾 Save &amp; Close
                    </button>
                  </div>

                  {/* Dot-Matrix Form Height & Feed Control (Visible in RAW_TEXT mode) */}
                  {hardwarePrinterConfig.mode === 'RAW_TEXT' && (
                    <>
                      <div className="col-12 col-md-6">
                        <label className="form-label fw-semibold text-secondary mb-1" style={{ fontSize: '0.78rem' }}>
                          Dot-Matrix Slip Height (Form Length)
                        </label>
                        <select
                          className="form-select form-select-sm border-secondary-subtle fw-bold"
                          value={hardwarePrinterConfig.formLines || 24}
                          onChange={(e) => setHardwarePrinterConfig({ ...hardwarePrinterConfig, formLines: Number(e.target.value) })}
                        >
                          <option value="24">📏 4.0 Inches / 24 Lines (Standard 8-Hole Continuous Slip - Recommended)</option>
                          <option value="27">📏 4.5 Inches / 27 Lines (9-Hole Continuous Slip)</option>
                          <option value="30">📏 5.0 Inches / 30 Lines (10-Hole Continuous Slip)</option>
                          <option value="36">📏 6.0 Inches / 36 Lines (12-Hole / Half A4 Slip)</option>
                          <option value="72">📏 12.0 Inches / 72 Lines (Full A4 Continuous Sheet)</option>
                        </select>
                        <div className="text-secondary mt-1" style={{ fontSize: '0.72rem' }}>
                          Select your physical paper height. <b>4.0 Inches (24 Lines)</b> matches standard 8-hole pre-printed continuous forms.
                        </div>
                      </div>

                      <div className="col-12 col-md-6">
                        <label className="form-label fw-semibold text-secondary mb-1" style={{ fontSize: '0.78rem' }}>
                          Paper Tear-off / Advance Mode
                        </label>
                        <select
                          className="form-select form-select-sm border-secondary-subtle fw-bold"
                          value={hardwarePrinterConfig.feedMode || 'EXACT_LINES'}
                          onChange={(e) => setHardwarePrinterConfig({ ...hardwarePrinterConfig, feedMode: e.target.value })}
                        >
                          <option value="EXACT_LINES">✂️ Exact Line Feeds (Stops precisely at tear perforation — No Extra Feed)</option>
                          <option value="FORM_FEED">📄 Hardware Form Feed (ESC/P FF \x0C Command)</option>
                          <option value="NONE">🛑 Stop immediately after last line (No padding)</option>
                        </select>
                        <div className="text-secondary mt-1" style={{ fontSize: '0.72rem' }}>
                          <b>Exact Line Feeds</b> ensures the paper stops exactly at the perforation line so zero extra paper is wasted.
                        </div>
                      </div>
                    </>
                  )}

                  {/* Paper — set by the slip template, never picked by hand */}
                  <div className="col-12">
                    <label className="form-label fw-semibold text-secondary mb-1" style={{ fontSize: '0.78rem' }}>
                      Paper Size &amp; Orientation
                    </label>
                    <div
                      className="d-flex align-items-center justify-content-between gap-2 border rounded-2 px-2 py-1"
                      style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--line)', minHeight: '31px' }}
                    >
                      <div className="d-flex align-items-center gap-2 flex-wrap">
                        <span className="badge bg-dark" style={{ fontSize: '0.72rem' }}>{selectedPaper.label}</span>
                        <span className="text-secondary" style={{ fontSize: '0.75rem' }}>{selectedPaper.dimensions}</span>
                        <span className="text-secondary" style={{ fontSize: '0.72rem' }}>
                          · {selectedPaper.marginMm}mm margin
                        </span>
                      </div>
                      <span className="text-success fw-semibold" style={{ fontSize: '0.72rem' }}>
                        ✓ Automatic
                      </span>
                    </div>
                    <div className="text-secondary mt-1" style={{ fontSize: '0.72rem' }}>
                      Taken from the <b>{(TEMPLATE_CATALOGUE.find(t => t.id === selectedTemplate) || {}).name || selectedTemplate}</b> template
                      and sent to Windows with the job.
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="row g-3">
            {/* Left Column: visual template picker — each card shows the real slip */}
            <div className="col-12 col-lg-5">
              <div className="card border-0 shadow-sm h-100" style={{ backgroundColor: '#ffffff', borderRadius: '8px', border: '1px solid var(--line)', overflow: 'hidden' }}>
                <div className="border-0 py-2.5 px-3 d-flex justify-content-between align-items-center" style={{ backgroundColor: 'var(--surface-2)', borderBottom: '1.5px solid var(--line-soft)' }}>
                  <span className="fw-bold" style={{ color: 'var(--ink)', fontSize: '0.88rem' }}>📄 Slip Template</span>
                  <span className="badge bg-secondary-subtle text-secondary border border-secondary-subtle" style={{ fontSize: '0.68rem' }}>
                    {TEMPLATE_CATALOGUE.length} designs
                  </span>
                </div>

                <div className="p-3">
                  <label className="form-label fw-semibold text-secondary mb-1" style={{ fontSize: '0.78rem' }}>
                    Slip printed for every weighment
                  </label>
                  <select
                    className="form-select form-select-sm fw-semibold"
                    value={selectedTemplate}
                    onChange={(e) => handleTemplateChange(e.target.value)}
                  >
                    {/* The paper against each name is the one that template
                        prints on, read from its print setup — so the list can be
                        read as "pick this design, get this sheet". */}
                    <optgroup label="Crystal Reports designs">
                      {rptTemplates.map((tpl) => (
                        <option key={tpl.id} value={tpl.id}>{tpl.name} — {getPaperForTemplate(tpl.id).label}</option>
                      ))}
                    </optgroup>
                    <optgroup label="App designs">
                      {appTemplates.map((tpl) => (
                        <option key={tpl.id} value={tpl.id}>{tpl.name} — {getPaperForTemplate(tpl.id).label}</option>
                      ))}
                    </optgroup>
                  </select>

                  {selectedTemplateInfo && (
                    <div className="border rounded-2 mt-3 px-2 py-2" style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--line)' }}>
                      <div className="d-flex justify-content-between align-items-center gap-1">
                        <span className="fw-bold text-truncate" style={{ fontSize: '0.8rem', color: 'var(--ink)' }}>
                          {selectedTemplateInfo.name}
                        </span>
                        <span className="badge bg-light text-secondary border" style={{ fontSize: '0.62rem' }}>
                          {selectedPaper.label}
                        </span>
                      </div>
                      <div className="text-secondary" style={{ fontSize: '0.7rem' }}>{selectedTemplateInfo.detail}</div>
                      <div className="text-primary fw-bold mt-1" style={{ fontSize: '0.68rem' }}>
                        ✓ In use · prints on {selectedPaper.label} ({selectedPaper.dimensions})
                      </div>
                    </div>
                  )}

                  {/* Page header printed above the slip */}
                  <label className="form-label fw-semibold text-secondary mb-1 mt-3" style={{ fontSize: '0.78rem' }}>
                    Page header
                  </label>
                  <select
                    className="form-select form-select-sm fw-semibold"
                    value={rptHeaderMode}
                    onChange={(e) => handleRptHeaderModeChange(e.target.value)}
                  >
                    {RPT_HEADER_MODES.map((m) => (
                      <option key={m.value} value={m.value}>{m.label}</option>
                    ))}
                  </select>

                  {rptHeaderMode === 'EMPTY' && (
                    <div className="d-flex align-items-center gap-2 mt-2">
                      <span className="text-secondary" style={{ fontSize: '0.72rem' }}>Blank space height</span>
                      <input
                        type="number"
                        min="0"
                        step="5"
                        className="form-control form-control-sm"
                        style={{ width: '90px', fontSize: '0.78rem' }}
                        value={rptHeaderGap}
                        onChange={(e) => handleRptHeaderGapChange(e.target.value)}
                      />
                      <span className="text-secondary" style={{ fontSize: '0.72rem' }}>px</span>
                    </div>
                  )}

                  {rptHeaderMode === 'COMPANY' && getCompanyHeaderLines().length === 0 && (
                    <div className="text-warning-emphasis mt-2" style={{ fontSize: '0.71rem' }}>
                      No address saved yet — fill in the <b>Address Setting</b> tab and press Save, or nothing will print here.
                    </div>
                  )}

                  {/* Scaled-down render of the actual slip: what you see is what prints */}
                  <div
                    className="border rounded-2 mt-2 overflow-hidden"
                    style={{ height: '150px', backgroundColor: '#ffffff', borderColor: 'var(--line)' }}
                  >
                    <div
                      style={{ width: '700px', transform: 'scale(0.30)', transformOrigin: 'top left', pointerEvents: 'none' }}
                      dangerouslySetInnerHTML={{ __html: generateSlipHtml(PREVIEW_TICKET, selectedTemplate) }}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Right Column: full-size preview of the selected slip */}
            <div className="col-12 col-lg-7">
              <div className="card border-0 shadow-sm h-100" style={{ backgroundColor: '#ffffff', borderRadius: '8px', border: '1px solid var(--line)', overflow: 'hidden' }}>
                <div className="border-0 py-2.5 px-3 d-flex justify-content-between align-items-center flex-wrap gap-2" style={{ backgroundColor: 'var(--surface-2)', borderBottom: '1.5px solid var(--line-soft)' }}>
                  <div className="d-flex align-items-center gap-2">
                    <span className="fw-bold" style={{ color: 'var(--ink)', fontSize: '0.88rem' }}>🔍 Preview</span>
                    <span className="badge bg-success-subtle text-success border border-success-subtle" style={{ fontSize: '0.68rem' }}>
                      {(TEMPLATE_CATALOGUE.find(t => t.id === selectedTemplate) || {}).name || selectedTemplate}
                    </span>
                  </div>
                  <div className="d-flex gap-2">
                    <button
                      className="btn btn-sm btn-outline-secondary fw-semibold py-0 px-2"
                      style={{ fontSize: '0.75rem' }}
                      onClick={() => setShowFullPreviewModal(true)}
                    >
                      Full Screen
                    </button>
                    <button
                      className="btn btn-sm btn-primary fw-semibold py-0 px-2"
                      style={{ fontSize: '0.75rem' }}
                      onClick={() => printTicket(PREVIEW_TICKET, selectedTemplate)}
                    >
                      🖨️ Test Print
                    </button>
                  </div>
                </div>

                <div className="p-3 overflow-auto" style={{ backgroundColor: 'var(--surface-2)', maxHeight: '520px' }}>
                  <div className="border bg-white p-3 shadow-sm rounded-2 mx-auto w-100" style={{ maxWidth: '680px', minHeight: '420px', borderColor: 'var(--line)' }}>
                    <div dangerouslySetInnerHTML={{ __html: generateSlipHtml(PREVIEW_TICKET, selectedTemplate) }} />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* FULL SCREEN TEMPLATE PREVIEW MODAL */}
      {showFullPreviewModal && (
        <div 
          className="position-fixed top-0 start-0 w-100 h-100 bg-dark bg-opacity-75 d-flex align-items-center justify-content-center p-3" 
          style={{ zIndex: 1050 }}
        >
          <div className="card shadow-lg w-100 h-100 max-vw-100 max-vh-100 d-flex flex-column" style={{ maxWidth: '900px', maxHeight: '90vh' }}>
            <div className="card-header bg-dark text-white d-flex justify-content-between align-items-center py-2 px-3">
              <span className="fw-bold">
                🔍 Full View — {(TEMPLATE_CATALOGUE.find(t => t.id === selectedTemplate) || {}).name || selectedTemplate}
              </span>
              <div className="d-flex gap-2">
                <button
                  className="btn btn-sm btn-success fw-bold px-3"
                  onClick={() => printTicket(PREVIEW_TICKET, selectedTemplate)}
                >
                  🖨️ Print Ticket
                </button>
                <button 
                  className="btn btn-sm btn-light fw-bold"
                  onClick={() => setShowFullPreviewModal(false)}
                >
                  ✕ Close
                </button>
              </div>
            </div>
            <div className="card-body overflow-auto p-4 bg-light d-flex justify-content-center align-items-start">
              <div className="bg-white p-4 shadow-sm border rounded-3 w-100" style={{ maxWidth: '720px' }}>
                <div dangerouslySetInnerHTML={{ __html: generateSlipHtml(PREVIEW_TICKET, selectedTemplate) }} />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: Address Setting (Matching Screenshot 1) */}
      {activeTab === 'address' && (
        <div className="d-flex flex-column gap-3">
          <div className="card p-3 border-0 shadow-sm" style={{ backgroundColor: '#ffffff', borderRadius: '8px', border: '1px solid var(--line)' }}>
            <div className="d-flex align-items-center gap-2 flex-wrap">
              <h6 className="fw-bold text-dark m-0 d-flex align-items-center gap-2">
                <span>🏢</span> Address Setting
              </h6>
              <span className="badge bg-light text-dark border px-2 py-1" style={{ fontSize: '0.72rem' }}>Printed on slips &amp; reports</span>
            </div>
          </div>

          <div className="row g-3 align-items-stretch">
            <div className="col-12 col-lg-6">
              <div className="card border-0 shadow-sm h-100" style={{ borderRadius: '8px', border: '1px solid var(--line)', overflow: 'hidden' }}>
                <div className="px-3 py-2 fw-bold border-bottom" style={{ background: 'var(--surface-2)' }}>Company Heading</div>
                <form
                  className="p-3 d-flex flex-column gap-3"
                  onSubmit={(e) => { e.preventDefault(); handleSaveAddress(); }}
                >
                  {[
                    { key: 'companyName', label: 'Line 1', hint: 'Company name — printed large and bold' },
                    { key: 'address1', label: 'Line 2', hint: 'Address' },
                    { key: 'address2', label: 'Line 3', hint: 'Address, phone or GSTIN (optional)' }
                  ].map((f) => (
                    <div key={f.key}>
                      <label className="form-label fw-bold text-uppercase mb-1" style={{ fontSize: '0.76rem', letterSpacing: '0.06em', color: 'var(--ink-label)' }}>
                        {f.label}
                      </label>
                      <input
                        className="form-control"
                        value={addressSettings[f.key] || ''}
                        onChange={(e) => setAddressSettings({ ...addressSettings, [f.key]: e.target.value })}
                      />
                    </div>
                  ))}
                  <div className="d-flex justify-content-end align-items-center gap-3 mt-1">
                    {addressSaved && (
                      <span className="fw-bold text-success" style={{ fontSize: '0.85rem' }}>
                        ✔ Saved — slips and reports will use this heading
                      </span>
                    )}
                    <button type="submit" className="btn btn-success fw-bold px-4">Save</button>
                  </div>
                </form>
              </div>
            </div>

            <div className="col-12 col-lg-6">
              <div className="card border-0 shadow-sm h-100" style={{ borderRadius: '8px', border: '1px solid var(--line)', overflow: 'hidden' }}>
                <div className="px-3 py-2 fw-bold border-bottom d-flex align-items-center" style={{ background: 'var(--surface-2)' }}>
                  Print Preview
                  <span className="text-muted small fw-normal ms-auto">How the heading appears on paper</span>
                </div>
                <div className="p-4 d-flex align-items-start justify-content-center" style={{ background: 'var(--surface-3)', flex: 1 }}>
                  <div className="bg-white shadow-sm w-100 px-4 py-3 text-center" style={{ maxWidth: 560, fontFamily: '"Times New Roman", serif', color: '#000' }}>
                    {['companyName', 'address1', 'address2'].every((k) => !String(addressSettings[k] || '').trim()) ? (
                      <div className="text-muted py-3" style={{ fontFamily: 'var(--font)', fontSize: '0.85rem' }}>
                        Nothing entered — slips will print without a heading.
                      </div>
                    ) : (
                      <>
                        {String(addressSettings.companyName || '').trim() && (
                          <div style={{ fontSize: '1.3rem', fontWeight: 700, letterSpacing: '0.02em' }}>{addressSettings.companyName}</div>
                        )}
                        {String(addressSettings.address1 || '').trim() && <div style={{ fontSize: '0.95rem' }}>{addressSettings.address1}</div>}
                        {String(addressSettings.address2 || '').trim() && <div style={{ fontSize: '0.95rem' }}>{addressSettings.address2}</div>}
                      </>
                    )}
                    <div style={{ borderTop: '1px solid #000', borderBottom: '1px solid #000', margin: '12px 0 0', padding: '4px 0', letterSpacing: '0.5em', fontWeight: 700, fontSize: '0.85rem' }}>
                      WEIGHMENT
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Operators Logins */}
      {activeTab === 'operators' && <OperatorLogins />}

      {/* Software Update (check / download / install / auto on-off) */}
      {isAdmin && activeTab === 'update' && <UpdateSettings />}

      {/* Audit Logs / Error Logs (read-only, admin only) */}
      {isAdmin && activeTab === 'auditlogs' && <LogViewer type="audit" />}
      {isAdmin && activeTab === 'errorlogs' && <LogViewer type="error" />}
      {activeTab === 'dcseq' && <DcNumberSettings />}

      {/* TAB 5: Camera IP Settings */}
      {activeTab === 'camera' && (
        <div className="fluent-card p-3">
          <h6 className="fw-bold mb-3 border-bottom pb-2">Camera IP Settings</h6>
          <CameraManagement />
        </div>
      )}

      {/* TAB 6: RF IDs Adding (Matching Screenshot 2 1:1) */}
      {activeTab === 'rfid' && (
        <div className="row g-3 align-items-stretch">
          {/* Left Form Box */}
          <div className="col-12 col-md-4">
            <div className="card p-3 d-flex flex-column h-100" style={{ backgroundColor: '#D8E2DC', border: '2px solid #5B8C5A', borderRadius: '4px' }}>
              <form onSubmit={handleSaveRfid} className="d-flex flex-column h-100">
                <div className="mb-2">
                  <label className="form-label text-dark fw-bold mb-1" style={{ fontSize: '0.8rem' }}>CARD NUMBER</label>
                  <input 
                    className="form-control form-control-sm bg-white border border-secondary" 
                    value={rfidForm.cardNumber} 
                    onChange={(e) => setRfidForm({ ...rfidForm, cardNumber: e.target.value })} 
                  />
                </div>

                <div className="mb-2">
                  <label className="form-label text-dark fw-bold mb-1" style={{ fontSize: '0.8rem' }}>VEHICLE</label>
                  <input 
                    className="form-control form-control-sm bg-white border border-secondary" 
                    value={rfidForm.vehicle} 
                    onChange={(e) => setRfidForm({ ...rfidForm, vehicle: e.target.value })} 
                  />
                </div>

                <div className="mb-2">
                  <label className="form-label text-dark fw-bold mb-1" style={{ fontSize: '0.8rem' }}>MATERIAL</label>
                  <input 
                    className="form-control form-control-sm bg-white border border-secondary" 
                    value={rfidForm.material} 
                    onChange={(e) => setRfidForm({ ...rfidForm, material: e.target.value })} 
                  />
                </div>

                <div className="mb-3">
                  <label className="form-label text-dark fw-bold mb-1" style={{ fontSize: '0.8rem' }}>CONTRACTOR</label>
                  <select 
                    className="form-select form-select-sm bg-white border border-secondary" 
                    value={rfidForm.contractor} 
                    onChange={(e) => setRfidForm({ ...rfidForm, contractor: e.target.value })}
                  >
                    <option value="">Select Contractor</option>
                    <option value="RAO CONTRACTS">RAO CONTRACTS</option>
                    <option value="SAI BUILDERS">SAI BUILDERS</option>
                    <option value="VK INFRA">VK INFRA</option>
                  </select>
                </div>

                <div className="d-flex gap-2 justify-content-center mt-auto">
                  <button type="submit" className="btn btn-sm fw-bold px-4 text-dark" style={{ backgroundColor: '#E0E000', border: '1px solid #666', minWidth: '80px' }}>Save</button>
                  <button type="button" className="btn btn-sm fw-bold px-4 text-white" style={{ backgroundColor: '#C84B4B', border: '1px solid #666', minWidth: '80px' }} onClick={() => setRfidForm({ cardNumber: '', vehicle: '', material: 'BOULDERS', contractor: '' })}>Delete</button>
                </div>
              </form>
            </div>
          </div>

          {/* Right Display Panel */}
          <div className="col-12 col-md-8">
            <div className="card p-3 d-flex flex-column h-100" style={{ backgroundColor: '#D8E2DC', border: '2px solid #5B8C5A', borderRadius: '4px' }}>
              <div className="table-responsive bg-white border border-secondary flex-grow-1 overflow-auto rounded-1" style={{ minHeight: '260px', maxHeight: '420px' }}>
                <table className="table table-bordered table-sm align-middle mb-0" style={{ fontSize: '0.82rem' }}>
                  <thead className="table-light text-secondary text-uppercase" style={{ fontSize: '0.75rem', backgroundColor: '#e9ecef' }}>
                    <tr>
                      <th style={{ width: '22%' }}>CARD NUMBER</th>
                      <th style={{ width: '25%' }}>VEHICLE</th>
                      <th style={{ width: '25%' }}>MATERIAL</th>
                      <th style={{ width: '20%' }}>CONTRACTOR</th>
                      <th style={{ width: '8%' }} className="text-center">ACTION</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rfidList.map((item) => (
                      <tr key={item.id}>
                        <td className="fw-bold">{item.cardNumber}</td>
                        <td>{item.vehicle}</td>
                        <td>{item.material}</td>
                        <td>{item.contractor || '—'}</td>
                        <td className="text-center">
                          <button className="btn btn-sm text-danger border-danger py-0 px-2" style={{ fontSize: '0.75rem', borderRadius: '10px' }} onClick={() => handleDeleteRfid(item.id)}>Del</button>
                        </td>
                      </tr>
                    ))}
                    {rfidList.length === 0 && (
                      <tr><td colSpan="5" className="text-center text-muted py-5">No registered RFID cards found.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 7: Transporter Vehicles (Matching Screenshot 3 1:1) */}
      {activeTab === 'transporter' && (
        <div className="row g-3 align-items-stretch">
          {/* Left Panel */}
          <div className="col-12 col-md-4">
            <div className="card p-3 d-flex flex-column h-100" style={{ backgroundColor: '#D8E2DC', border: '2px solid #5B8C5A', borderRadius: '4px' }}>
              <div className="mb-2">
                <label className="form-label text-dark fw-bold mb-1" style={{ fontSize: '0.8rem' }}>TRANSPORTER</label>
                <input 
                  className="form-control form-control-sm bg-white border border-secondary" 
                  value={transporterForm.transporter} 
                  onChange={(e) => setTransporterForm({ ...transporterForm, transporter: e.target.value })} 
                />
              </div>

              <div className="mb-3">
                <label className="form-label text-dark fw-bold mb-1" style={{ fontSize: '0.8rem' }}>VEHICLE</label>
                <input 
                  className="form-control form-control-sm bg-white border border-secondary" 
                  value={transporterForm.vehicleNo} 
                  onChange={(e) => setTransporterForm({ ...transporterForm, vehicleNo: e.target.value })} 
                />
              </div>

              <div className="d-flex gap-2 justify-content-center mt-auto">
                <button 
                  type="button" 
                  className="btn btn-sm fw-bold px-4 text-dark" 
                  style={{ backgroundColor: '#E0E000', border: '1px solid #666', minWidth: '80px' }}
                  onClick={() => {
                    if (!transporterForm.transporter || !transporterForm.vehicleNo) return setMsg('Error: Please enter Transporter and Vehicle');
                    setTransporterList([...transporterList, { id: Date.now(), ...transporterForm }]);
                    setTransporterForm({ transporter: '', vehicleNo: '', capacity: '' });
                  }}
                >
                  Save
                </button>
                <button 
                  type="button" 
                  className="btn btn-sm fw-bold px-4 text-white" 
                  style={{ backgroundColor: '#C84B4B', border: '1px solid #666', minWidth: '80px' }}
                  onClick={() => setTransporterForm({ transporter: '', vehicleNo: '', capacity: '' })}
                >
                  Delete
                </button>
              </div>
            </div>
          </div>

          {/* Right Panel */}
          <div className="col-12 col-md-8">
            <div className="card p-3 d-flex flex-column h-100" style={{ backgroundColor: '#D8E2DC', border: '2px solid #5B8C5A', borderRadius: '4px' }}>
              <div className="table-responsive bg-white border border-secondary flex-grow-1 overflow-auto rounded-1" style={{ minHeight: '260px', maxHeight: '420px' }}>
                <table className="table table-bordered table-sm align-middle mb-0" style={{ fontSize: '0.82rem' }}>
                  <thead className="table-light text-secondary text-uppercase" style={{ fontSize: '0.75rem', backgroundColor: '#e9ecef' }}>
                    <tr>
                      <th style={{ width: '45%' }}>TRANSPORTER</th>
                      <th style={{ width: '45%' }}>VEHICLE</th>
                      <th style={{ width: '10%' }} className="text-center">ACTION</th>
                    </tr>
                  </thead>
                  <tbody>
                    {transporterList.map(t => (
                      <tr key={t.id}>
                        <td className="fw-bold">{t.transporter}</td>
                        <td>{t.vehicleNo}</td>
                        <td className="text-center">
                          <button className="btn btn-sm text-danger border-danger py-0 px-2" style={{ fontSize: '0.75rem', borderRadius: '10px' }} onClick={() => setTransporterList(transporterList.filter(x => x.id !== t.id))}>Del</button>
                        </td>
                      </tr>
                    ))}
                    {transporterList.length === 0 && (
                      <tr><td colSpan="3" className="text-center text-muted py-5">No transporter records registered.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 8: Get Old DC (Matching Screenshot 4 1:1) */}
      {activeTab === 'olddc' && (
        <div className="row g-3 align-items-stretch">
          {/* Left Box */}
          <div className="col-12 col-md-4">
            <div className="card p-3 d-flex flex-column h-100" style={{ backgroundColor: '#D8E2DC', border: '2px solid #5B8C5A', borderRadius: '4px' }}>
              <form onSubmit={handleSearchOldDc} className="d-flex flex-column h-100">
                <div className="d-flex align-items-center gap-2 mb-2">
                  <label className="fw-bold text-dark text-nowrap" style={{ width: '90px', fontSize: '0.82rem' }}>DC Number :</label>
                  <input 
                    className="form-control form-control-sm bg-white border border-secondary" 
                    value={searchDc} 
                    onChange={(e) => setSearchDc(e.target.value)} 
                  />
                </div>

                <div className="d-flex align-items-center gap-2 mb-2">
                  <label className="fw-bold text-dark text-nowrap" style={{ width: '90px', fontSize: '0.82rem' }}>Date</label>
                  <input 
                    type="text" 
                    className="form-control form-control-sm bg-white border border-secondary" 
                    defaultValue="21-07-2026" 
                  />
                </div>

                <div className="d-flex align-items-center gap-2 mb-3">
                  <label className="fw-bold text-dark text-nowrap" style={{ width: '90px', fontSize: '0.82rem' }}>Type :</label>
                  <select className="form-select form-select-sm bg-white border border-secondary">
                    <option value="All">All Transactions</option>
                    <option value="Sales">Sales Weighment</option>
                    <option value="Boulders">Boulders</option>
                  </select>
                </div>

                <div className="d-flex justify-content-end mt-auto">
                  <button 
                    type="submit" 
                    className="btn btn-sm fw-bold px-4 text-white" 
                    style={{ backgroundColor: '#C84B4B', border: '1px solid #666', minWidth: '70px' }}
                  >
                    Get
                  </button>
                </div>
              </form>
            </div>
          </div>

          {/* Right Display Box */}
          <div className="col-12 col-md-8">
            <div className="card p-3 d-flex flex-column h-100" style={{ backgroundColor: '#D8E2DC', border: '2px solid #5B8C5A', borderRadius: '4px' }}>
              <div className="d-flex flex-column gap-2 mb-3">
                <div className="d-flex align-items-center gap-2">
                  <label className="fw-bold text-dark text-nowrap" style={{ width: '100px', fontSize: '0.82rem' }}>Vehicle :</label>
                  <input className="form-control form-control-sm bg-white border border-secondary" value={oldDcResult?.vehicle || ''} readOnly />
                </div>

                <div className="d-flex align-items-center gap-2">
                  <label className="fw-bold text-dark text-nowrap" style={{ width: '100px', fontSize: '0.82rem' }}>Party :</label>
                  <input className="form-control form-control-sm bg-white border border-secondary" value={oldDcResult?.contractor || oldDcResult?.party || ''} readOnly />
                </div>

                <div className="d-flex align-items-center gap-2">
                  <label className="fw-bold text-dark text-nowrap" style={{ width: '100px', fontSize: '0.82rem' }}>Material :</label>
                  <input className="form-control form-control-sm bg-white border border-secondary" value={oldDcResult?.material || ''} readOnly />
                </div>

                <div className="d-flex align-items-center gap-2">
                  <label className="fw-bold text-dark text-nowrap" style={{ width: '100px', fontSize: '0.82rem' }}>Source :</label>
                  <input className="form-control form-control-sm bg-white border border-secondary" value="BMW Quarry" readOnly />
                </div>

                <div className="d-flex align-items-center gap-2">
                  <label className="fw-bold text-dark text-nowrap" style={{ width: '100px', fontSize: '0.82rem' }}>Destination :</label>
                  <input className="form-control form-control-sm bg-white border border-secondary" value="Stock Yard" readOnly />
                </div>

                <div className="d-flex align-items-center gap-2">
                  <label className="fw-bold text-dark text-nowrap" style={{ width: '100px', fontSize: '0.82rem' }}>Gross :</label>
                  <input className="form-control form-control-sm bg-white border border-secondary" value={oldDcResult?.gross || ''} readOnly />
                </div>

                <div className="d-flex align-items-center gap-2">
                  <label className="fw-bold text-dark text-nowrap" style={{ width: '100px', fontSize: '0.82rem' }}>Tare :</label>
                  <input className="form-control form-control-sm bg-white border border-secondary" value={oldDcResult?.tare || ''} readOnly />
                </div>

                <div className="d-flex align-items-center gap-2">
                  <label className="fw-bold text-dark text-nowrap" style={{ width: '100px', fontSize: '0.82rem' }}>Nett :</label>
                  <input className="form-control form-control-sm bg-white border border-secondary fw-bold" value={oldDcResult?.net || ''} readOnly />
                </div>
              </div>

              <div className="d-flex gap-2 justify-content-center mt-auto">
                <button 
                  type="button" 
                  className="btn btn-sm fw-bold px-3 text-white" 
                  style={{ backgroundColor: '#C84B4B', border: '1px solid #666' }}
                  onClick={() => printTicket({ dcNum: searchDc || '1', vehicle: oldDcResult?.vehicle || 'TEST', material: oldDcResult?.material || 'Gravel', party: oldDcResult?.party || 'BMW', gross: oldDcResult?.gross || '56750', tare: oldDcResult?.tare || '16500', net: oldDcResult?.net || '40250' })}
                >
                  Print Bill
                </button>
                <button 
                  type="button" 
                  className="btn btn-sm fw-bold px-3 text-white" 
                  style={{ backgroundColor: '#C84B4B', border: '1px solid #666' }}
                  onClick={() => printTicket({ dcNum: searchDc || '1', vehicle: oldDcResult?.vehicle || 'TEST', material: oldDcResult?.material || 'Gravel', party: oldDcResult?.party || 'BMW', gross: oldDcResult?.gross || '56750', tare: oldDcResult?.tare || '16500', net: oldDcResult?.net || '40250' })}
                >
                  DC Print
                </button>
                <button 
                  type="button" 
                  className="btn btn-sm fw-bold px-3 text-white" 
                  style={{ backgroundColor: '#C84B4B', border: '1px solid #666' }}
                  onClick={() => setMsg('Gate pass printing is not set up yet.')}
                >
                  Gate Pass
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3B: Document Scanner Settings & Testing (Samsung SCX-3401) */}
      {activeTab === 'scanner' && (
        <div className="row g-3">
          <div className="col-12 col-lg-6">
            <div className="card shadow-sm border-0 bg-white h-100 p-3" style={{ borderRadius: '8px', border: '1px solid var(--line)' }}>
              <div className="d-flex justify-content-between align-items-center border-bottom pb-2 mb-3">
                <span className="fw-bold text-dark" style={{ fontSize: '0.92rem' }}>
                  🖨️ Physical Scanner Hardware & WIA Status
                </span>
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary py-1 px-2"
                  onClick={loadScannerDevices}
                >
                  🔄 Refresh Devices
                </button>
              </div>

              <div className="alert alert-info py-2 px-3 mb-3 small" style={{ borderRadius: '6px' }}>
                <b>Supported Devices:</b> Samsung SCX-3401 Laser Multifunction Scanner, HP, Canon, Epson, Brother & all Windows WIA/TWAIN scanners.
              </div>

              {/* Detected Scanners */}
              <div className="mb-3">
                <label className="form-label small fw-bold text-secondary mb-1">DETECTED SCANNERS IN WINDOWS</label>
                {scannerDevices.length > 0 ? (
                  <div className="list-group list-group-flush border rounded">
                    {scannerDevices.map((dev) => (
                      <label
                        key={dev.id}
                        className={`list-group-item list-group-item-action d-flex justify-content-between align-items-center p-2.5 ${selectedScannerId === dev.id ? 'active' : ''}`}
                        style={{ cursor: 'pointer' }}
                        onClick={() => setSelectedScannerId(dev.id)}
                      >
                        <div>
                          <div className="fw-bold">{dev.name}</div>
                          <small className="opacity-75">{dev.description || 'Windows Image Acquisition (WIA) Device'}</small>
                        </div>
                        <span className="badge bg-success">Ready</span>
                      </label>
                    ))}
                  </div>
                ) : (
                  <div className="p-3 bg-light rounded border text-center text-muted small">
                    <p className="mb-1 fw-bold text-secondary">Samsung SCX-3401 Default Driver</p>
                    <small>Plug in your Samsung SCX-3401 via USB to see hardware status.</small>
                  </div>
                )}
              </div>

              {/* Test Scan Profile */}
              <div className="row g-2 mb-3">
                <div className="col-6">
                  <label className="form-label small fw-bold text-secondary mb-1">SCAN RESOLUTION</label>
                  <select
                    className="form-select form-select-sm"
                    value={scannerTestDpi}
                    onChange={(e) => setScannerTestDpi(e.target.value)}
                  >
                    <option value={150}>150 DPI (Fast Weighment Receipt)</option>
                    <option value={200}>200 DPI (Medium Quality)</option>
                    <option value={300}>300 DPI (High Quality ID Proof)</option>
                  </select>
                </div>
                <div className="col-6">
                  <label className="form-label small fw-bold text-secondary mb-1">COLOR MODE</label>
                  <select
                    className="form-select form-select-sm"
                    value={scannerTestColor}
                    onChange={(e) => setScannerTestColor(e.target.value)}
                  >
                    <option value="color">Full Color (Standard)</option>
                    <option value="grayscale">Grayscale</option>
                    <option value="bw">Black & White</option>
                  </select>
                </div>
              </div>

              {/* Action */}
              <button
                type="button"
                className="btn btn-success fw-bold w-100 py-2 mt-auto d-flex align-items-center justify-content-center gap-2"
                onClick={handleTestScan}
                disabled={isTestingScan}
                style={{ backgroundColor: '#1D7A4C', borderColor: '#16603B' }}
              >
                {isTestingScan ? (
                  <>
                    <span className="spinner-border spinner-border-sm" role="status"></span>
                    <span>Scanning from Samsung SCX-3401...</span>
                  </>
                ) : (
                  <>
                    <span>📥</span>
                    <span>Perform Test Scan Now</span>
                  </>
                )}
              </button>

              {scannerStatusMsg && (
                <div className="mt-3 p-2 bg-light rounded border small text-center fw-semibold text-secondary">
                  {scannerStatusMsg}
                </div>
              )}
            </div>
          </div>

          {/* Right Preview Column */}
          <div className="col-12 col-lg-6">
            <div className="card shadow-sm border-0 bg-white h-100 p-3 d-flex flex-column" style={{ borderRadius: '8px', border: '1px solid var(--line)', minHeight: '380px' }}>
              <div className="fw-bold text-dark border-bottom pb-2 mb-3">
                👁️ Test Scan Output Preview
              </div>

              <div className="flex-grow-1 d-flex align-items-center justify-content-center bg-light rounded border p-3 text-center overflow-auto" style={{ minHeight: '260px' }}>
                {testScanResult ? (
                  <div>
                    <img
                      src={testScanResult.previewBase64}
                      alt="Test Scan"
                      className="img-fluid rounded shadow-sm border"
                      style={{ maxHeight: '280px', objectFit: 'contain' }}
                    />
                    <div className="small text-muted mt-2">
                      <b>File:</b> {testScanResult.fileName} ({(testScanResult.fileSize / 1024).toFixed(1)} KB)
                    </div>
                  </div>
                ) : (
                  <div className="text-muted p-4">
                    <div style={{ fontSize: '3rem', opacity: 0.3 }}>📄</div>
                    <div className="fw-semibold mt-2">No Test Scan Executed</div>
                    <small>Place a document on the Samsung SCX-3401 glass and click "Perform Test Scan Now".</small>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
