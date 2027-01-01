import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { ConfirmProvider } from "./ConfirmDialog";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "./styles.css";
import "./polish-library.css";
import "./polish-reader.css";
import "./polish-settings.css";
import "./polish-chat.css";
import "./polish-pdf-theme.css";
import { applyThemeDocument, prefersDarkScheme, readStoredPdfNight, readStoredPdfPaper, readStoredPdfPaperColor, readStoredThemeMode, resolveTheme } from "./theme";

// Apply the saved theme before the first paint so the library never flashes white.
applyThemeDocument(
  resolveTheme(readStoredThemeMode(), prefersDarkScheme()),
  readStoredPdfNight(),
  readStoredPdfPaper(),
  readStoredPdfPaperColor(),
);

const queryClient = new QueryClient({ defaultOptions: { queries: {
  staleTime: 30_000, gcTime: 60_000, retry: 1, refetchOnWindowFocus: false,
} } });

class ErrorBoundary extends React.Component<React.PropsWithChildren, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() { return { failed: true }; }

  render() {
    if (this.state.failed) return <main className="empty" role="alert">
      <h2>阅读界面发生错误</h2>
      <button className="btn primary" onClick={() => window.location.reload()}>重新加载</button>
    </main>;
    return this.props.children;
  }
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary><QueryClientProvider client={queryClient}><ConfirmProvider><App /></ConfirmProvider></QueryClientProvider></ErrorBoundary>
  </React.StrictMode>,
);
