import React, { useEffect } from 'react';
import CameraPlayer from './CameraPlayer.jsx';

export default function CameraPreviewModal({ camera, onClose }) {
  // ESC key listener to quickly dismiss preview
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  if (!camera) return null;

  return (
    <div 
      className="position-fixed top-0 start-0 w-100 h-100 d-flex flex-column align-items-center justify-content-center" 
      style={{ 
        zIndex: 9999, 
        backgroundColor: 'rgba(5, 10, 20, 0.88)', 
        backdropFilter: 'blur(10px)',
        padding: '20px'
      }}
      onClick={onClose}
    >
      {/* Centered Modal Container - Pure Video Frame */}
      <div 
        className="position-relative overflow-hidden rounded-3 shadow-2xl"
        style={{ 
          width: '100%', 
          maxWidth: '1120px',
          aspectRatio: '16 / 9',
          maxHeight: '92vh',
          backgroundColor: '#000000',
          border: '1px solid rgba(255, 255, 255, 0.15)',
          boxShadow: '0 25px 70px rgba(0, 0, 0, 0.95)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Floating Close Button */}
        <button 
          type="button" 
          className="btn btn-dark btn-sm position-absolute top-0 end-0 m-3 d-flex align-items-center justify-content-center"
          style={{ 
            zIndex: 20,
            width: '36px',
            height: '36px',
            borderRadius: '50%',
            backgroundColor: 'rgba(0, 0, 0, 0.65)',
            border: '1px solid rgba(255, 255, 255, 0.3)',
            color: '#ffffff',
            fontSize: '1.1rem',
            backdropFilter: 'blur(4px)',
            cursor: 'pointer'
          }}
          onClick={onClose}
          title="Close (ESC)"
        >
          ✕
        </button>

        {/* Live Stream with objectFit="contain" to prevent any cutting/cropping */}
        <CameraPlayer camera={camera} mode="fmp4" handshake={false} objectFit="contain" />
      </div>
    </div>
  );
}
