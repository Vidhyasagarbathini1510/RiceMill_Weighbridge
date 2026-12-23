import React, { useState, useEffect } from 'react';
import { api } from '../api/client';
import ScannerModal from './ScannerModal';
import DocumentViewerModal from './DocumentViewerModal';

/**
 * AttachedDocumentsTray.jsx
 * ----------------------------------------------------------------------------
 * A compact, elegant toolbar & tray displaying scanned documents attached to a DC.
 * Provides instant "Scan Document" button, document count badge, and thumbnail cards.
 * ----------------------------------------------------------------------------
 */
export default function AttachedDocumentsTray({
  transactionType = 'PURCHASE',
  dcNo = '',
  transactionUuid = null,
  readOnly = false,
  onDocumentsChange = () => {}
}) {
  const [documents, setDocuments] = useState([]);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (dcNo && dcNo !== 'TEMP') {
      loadDocuments();
    } else {
      setDocuments([]);
    }
  }, [dcNo, transactionType]);

  const loadDocuments = async () => {
    if (!dcNo) return;
    setLoading(true);
    try {
      const res = await api.scanner.getDocuments(transactionType, dcNo);
      if (res && res.success && res.documents) {
        setDocuments(res.documents);
        onDocumentsChange(res.documents);
      }
    } catch (e) {
      console.warn('Error loading documents for DC:', dcNo, e);
    } finally {
      setLoading(false);
    }
  };

  const handleDocumentAttached = (newDoc) => {
    loadDocuments();
  };

  const handleDocumentDeleted = (deletedId) => {
    setDocuments(prev => prev.filter(d => d.id !== deletedId));
  };

  return (
    <div className="attached-documents-tray p-2 bg-white rounded border shadow-sm my-2">
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2">
        {/* Title & Badge */}
        <div className="d-flex align-items-center gap-2">
          <span style={{ fontSize: '1.2rem' }}>📎</span>
          <span className="fw-bold text-dark" style={{ fontSize: '0.9rem' }}>Attached Proofs / Documents</span>
          <span className="badge rounded-pill bg-secondary" style={{ fontSize: '0.75rem' }}>
            {documents.length}
          </span>
          {loading && <span className="spinner-border spinner-border-sm text-primary" role="status"></span>}
        </div>

        {/* Scan Document Action */}
        {!readOnly && (
          <button
            type="button"
            className="btn btn-sm btn-outline-primary d-flex align-items-center gap-1 py-1 px-2 fw-semibold"
            onClick={() => setIsScannerOpen(true)}
            style={{ fontSize: '0.82rem' }}
          >
            <span>🖨️</span>
            <span>Scan Document</span>
          </button>
        )}
      </div>

      {/* Document Chips / Thumbnails */}
      {documents.length > 0 ? (
        <div className="d-flex flex-wrap gap-2 mt-2 pt-2 border-top">
          {documents.map((doc) => (
            <div
              key={doc.id}
              className="d-flex align-items-center gap-2 p-1 px-2 rounded border bg-light shadow-sm"
              style={{ cursor: 'pointer', transition: 'all 0.15s ease-in-out', maxWidth: '240px' }}
              onClick={() => setSelectedDoc(doc)}
              title="Click to view full document"
            >
              <span style={{ fontSize: '1.1rem' }}>📄</span>
              <div className="text-truncate" style={{ fontSize: '0.8rem' }}>
                <div className="fw-semibold text-dark text-truncate">
                  {doc.doc_category ? doc.doc_category.replace(/_/g, ' ') : doc.file_name}
                </div>
                <small className="text-muted text-truncate d-block" style={{ fontSize: '0.7rem' }}>
                  {doc.created_at ? new Date(doc.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''} · {(doc.file_size / 1024).toFixed(0)}KB
                </small>
              </div>
              <span className="text-primary small ms-auto">👁️</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="text-muted small mt-1" style={{ fontSize: '0.78rem' }}>
          No physical documents attached to this DC yet. Place document on Samsung SCX-3401 and click <b>Scan Document</b>.
        </div>
      )}

      {/* Modals */}
      <ScannerModal
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        transactionType={transactionType}
        dcNo={dcNo}
        transactionUuid={transactionUuid}
        onDocumentAttached={handleDocumentAttached}
      />

      <DocumentViewerModal
        isOpen={!!selectedDoc}
        onClose={() => setSelectedDoc(null)}
        document={selectedDoc}
        onDeleted={handleDocumentDeleted}
      />
    </div>
  );
}
