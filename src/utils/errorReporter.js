// Sends uncaught UI errors to the Error Log (main process). Passive: it only listens,
// it never changes how the app behaves. Passwords / tokens are scrubbed in the main process.
if (typeof window !== 'undefined' && window.electronAPI?.logRendererError) {
  const report = (message, stack) => {
    try {
      window.electronAPI.logRendererError({
        message: String(message || 'UI error').slice(0, 1000),
        stack: stack ? String(stack).slice(0, 4000) : undefined,
        page: window.location.hash || '',
        location: window.location.pathname
      }).catch(() => {});
    } catch (_) { /* never let reporting break the page */ }
  };

  window.addEventListener('error', (e) => {
    if (!e || (!e.message && !e.error)) return; // resource-load noise
    report(e.message || (e.error && e.error.message), e.error && e.error.stack);
  });
  window.addEventListener('unhandledrejection', (e) => {
    const r = e && e.reason;
    report(`Unhandled promise rejection: ${(r && r.message) || r}`, r && r.stack);
  });
}
