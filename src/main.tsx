import { Component, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { FirebaseProvider } from './firebase/FirebaseContext';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class AppErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error.message || 'Unexpected rendering error.' };
  }

  render() {
    if (this.state.hasError) {
      let isFirestoreError = false;
      let errorDetails: any = null;
      try {
        errorDetails = JSON.parse(this.state.message);
        if (errorDetails && errorDetails.operationType) {
          isFirestoreError = true;
        }
      } catch {}

      return (
        <div className="min-h-screen flex items-center justify-center bg-[#FFFFFF] p-6 text-[#111111]">
          <div className="max-w-lg w-full rounded-2xl border border-[#EAEAEA] bg-[#FFFFFF] p-6">
            <h1 className="font-display text-lg font-semibold text-[#111111]">
              {isFirestoreError ? 'Firestore Permission & Security Notice' : 'OriginZero Execution Exception'}
            </h1>
            <p className="mt-2 text-xs text-[#6B7280]">
              {isFirestoreError
                ? `Operation [${errorDetails.operationType}] on path [${errorDetails.path}] was intercepted.`
                : this.state.message}
            </p>
            {isFirestoreError && (
              <pre className="mt-3 p-3 rounded-lg bg-[#FFFFFF] border border-[#EAEAEA] font-mono text-[11px] text-[#111111] overflow-x-auto">
                {JSON.stringify(errorDetails, null, 2)}
              </pre>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 rounded-full bg-[#111111] px-4 py-2 text-xs font-mono font-medium text-[#FFFFFF] hover:opacity-90 transition-opacity"
            >
              Reload application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <FirebaseProvider>
      <App />
    </FirebaseProvider>
  </AppErrorBoundary>
);
