import { Loader2 } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ChatPage } from './pages/ChatPage';

function ChatShell() {
  const { ready } = useAuth();

  if (!ready) {
    return (
      <div className="h-dvh bg-[#090B0E] text-slate-300 flex items-center justify-center gap-2.5 text-sm">
        <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
        <span>Loading VideoMind AI...</span>
      </div>
    );
  }

  return <ChatPage />;
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <ChatShell />
      </AuthProvider>
    </ErrorBoundary>
  );
}
