import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { ConfirmProvider } from "./ConfirmDialog";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "./styles.css";
import "./polish-library.css";
import "./polish-reader.css";
import "./polish-pdf-theme.css";
import "./polish-settings.css";
import "./polish-chat.css";
import { applyThemeDocument, prefersDarkScheme, readStoredPdfNight, readStoredThemeMode, resolveTheme } from "./theme";

// Apply the saved theme before the first paint so the library never flashes white.
applyThemeDocument(resolveTheme(readStoredThemeMode(), prefersDarkScheme()), readStoredPdfNight());

const queryClient = new QueryClient({ defaultOptions: { queries: {
  staleTime: 30_000, gcTime: 60_000, retry: 1, refetchOnWindowFocus: false,
} } });

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}><ConfirmProvider><App /></ConfirmProvider></QueryClientProvider>
  </React.StrictMode>,
);
