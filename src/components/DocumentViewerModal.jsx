import React, { useState, useEffect } from 'react';
import { api } from '../api/client';

/**
 * DocumentViewerModal.jsx
 * ----------------------------------------------------------------------------
 * In-app viewer for attached scanned documents (PDF / JPG / PNG).
 * Provides viewing, zoom, full-screen, native Windows opening, printing,
 * and deleting attached documents.
 * ----------------------------------------------------------------------------
 */
export default function DocumentViewerModal({
  isOpen,
  onClose,
  document: doc,
  onDeleted = () => {}
}) {
  const [dataUrl, setDataUrl] = useState(null);
  const [loading, setLoading] = useState(false);
  const [zoomLevel, setZoomLevel] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false); // first click arms the Delete button

  useEffect(() => {
    if (isOpen && doc) {
      setDataUrl(null);
      setError('');
      setZoomLevel(1);
      setRotation(0);
      setConfirmDelete(false);
      loadDocData();
    }
  }, [isOpen, doc]);

  const loadDocData = async () => {
    if (!doc || !doc.file_path) return;
    setLoading(true);
    try {
      const res = await api.scanner.readDocumentData(doc.file_path);
      if (res && res.success && res.dataUrl) {
        setDataUrl(res.dataUrl);
      } else {
        setError('Could not load document preview. You can open it in Windows viewer.');
      }
    } catch (e) {
      setError(e.message || 'Error loading preview');
    } finally {
      setLoading(false);
    }
  };

  const handleOpenExternal = async () => {
    if (doc?.file_path) {
      await api.scanner.openDocument(doc.file_path);
    }
  };

  const handleDelete = async () => {
    if (!doc?.id) return;
    // No popup: the first click turns the button into "Click again to delete"
    if (!confirmDelete) {
      setConfirmDelete(true);
      setTimeout(() => setConfirmDelete(false), 4000);
      return;
    }
    setConfirmDelete(false);
    const res = await api.scanner.deleteDocument(doc.id);
    if (res && res.success) {
      onDeleted(doc.id);
      onClose();
    } else {
      setError(res?.error || 'Failed to delete document');
    }
  };

  const handlePrint = () => {
    if (!dataUrl) {
      handleOpenExternal();
      return;
    }
    const printWin = window.open('', '_blank');
    if (printWin) {
      printWin.document.write(`
        <html>
          <head>
            <title>${doc.file_name || 'Scanned Document'}</title>
            <style>
              body { margin: 0; display: flex; justify-content: center; align-items: center; background: #fff; }
              img { max-width: 100%; height: auto; }
            </style>
          </head>
          <body onload="window.print(); window.close();">
            <img src="${dataUrl}" />
          </body>
        </html>
      `);
      printWin.document.close();
    }
  };

  if (!isOpen || !doc) return null;

  return (
    <div className="modal show d-block" tabIndex="-1" style={{ backgroundColor: 'rgba(15, 23, 42, 0.8)', zIndex: 1070 }}>
      <div className="modal-dialog modal-lg modal-dialog-centered" style={{ maxWidth: '900px' }}>
        <div className="modal-content shadow-lg border-0" style={{ borderRadius: '12px', overflow: 'hidden' }}>
          
          {/* Header */}
          <div className="modal-header bg-dark text-white py-2 px-3 d-flex justify-content-between align-items-center">
            <div className="d-flex align-items-center gap-2">
              <span>📄</span>
              <div>
                <h6 className="modal-title mb-0 fw-bold">
                  {doc.doc_category ? doc.doc_category.replace(/_/g, ' ') : 'Attached Document'} — {doc.file_name}
                </h6>
                <small className="text-light opacity-75">
                  DC #{doc.dc_no} | Scanned: {doc.created_at ? new Date(doc.created_at).toLocaleString() : 'N/A'}
                </small>
              </div>
            </div>
            <div className="d-flex align-items-center gap-2">
              <button type="button" className="btn btn-sm btn-outline-light" onClick={handleOpenExternal} title="Open in Windows Default App">
                🪟 Windows Viewer
              </button>
              <button type="button" className="btn btn-sm btn-outline-light" onClick={handlePrint} title="Print Document">
                🖨️ Print
              </button>
              <button type="button" className="btn btn-sm btn-outline-danger" onClick={handleDelete} title="Delete Document">
                {confirmDelete ? '⚠️ Click again to delete' : '🗑️ Delete'}
              </button>
              <button type="button" className="btn-close btn-close-white ms-2" onClick={onClose}></button>
            </div>
          </div>

          {/* Body Preview */}
          <div className="modal-body p-3 bg-light text-center" style={{ minHeight: '450px', maxHeight: '75vh', overflow: 'auto' }}>
            {loading ? (
              <div className="py-5">
                <div className="spinner-border text-primary" role="status"></div>
                <div className="mt-2 text-muted">Loading document...</div>
              </div>
            ) : error ? (
              <div className="py-5 text-danger">
                <p>{error}</p>
                <button className="btn btn-primary btn-sm" onClick={handleOpenExternal}>
                  Open Directly in Windows Viewer
                </button>
              </div>
            ) : dataUrl ? (
              <div className="d-inline-block position-relative">
                {/* Controls */}
                <div className="position-fixed" style={{ top: '80px', right: '30px', zIndex: 10 }}>
                  <div className="btn-group-vertical btn-group-sm shadow">
                    <button className="btn btn-secondary" onClick={() => setZoomLevel(z => Math.min(z + 0.2, 2.5))}>🔍+</button>
                    <button className="btn btn-secondary" onClick={() => setZoomLevel(z => Math.max(z - 0.2, 0.5))}>🔍-</button>
                    <button className="btn btn-secondary" onClick={() => setRotation(r => (r + 90) % 360)}>🔄</button>
                    <button className="btn btn-secondary" onClick={() => { setZoomLevel(1); setRotation(0); }}>1:1</button>
                  </div>
                </div>

                <img
                  src={dataUrl}
                  alt={doc.file_name}
                  className="img-fluid rounded shadow-sm"
                  style={{
                    transform: `scale(${zoomLevel}) rotate(${rotation}deg)`,
                    transition: 'transform 0.15s ease-out',
                    maxHeight: '68vh'
                  }}
                />
              </div>
            ) : (
              <div className="py-5 text-muted">Preview unavailable.</div>
            )}
          </div>

          {/* Footer Info */}
          {doc.notes && (
            <div className="modal-footer bg-white py-2 px-3 d-flex justify-content-between">
              <small className="text-muted">
                <b>Notes:</b> {doc.notes}
              </small>
              <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
                Close
              </button>
            </div>
          )}

        </div>
      </div>
    </div>
  );
}
