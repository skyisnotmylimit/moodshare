import React, { useState, useEffect } from 'react';
import { initializeApp } from 'firebase/app';
import type { FirebaseApp } from 'firebase/app';
import { 
  getFirestore, 
  collection, 
  addDoc, 
  onSnapshot, 
  serverTimestamp,
  Firestore,
  Timestamp,
  CollectionReference
} from 'firebase/firestore';
import type { DocumentData } from 'firebase/firestore';
import { 
  getAuth, 
  onAuthStateChanged,
  signInWithCustomToken,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  updateProfile,
  signOut
} from 'firebase/auth';
import type { User, Auth } from 'firebase/auth';
import { 
  Heart,
  Send,
  CheckCircle2,
  Clock,
  Info,
  LogIn,
  UserPlus,
  LogOut,
  ArrowLeft
} from 'lucide-react';

// --- Interfaces ---

interface Mood {
  id: number;
  emoji: string;
  label: string;
  color: string;
  border: string;
  text: string;
}

interface MoodEntry {
  id: string;
  username: string;
  mood: Mood;
  text: string;
  timestamp: Timestamp | null;
  userId: string;
}

type ViewState = 'feed' | 'login' | 'signup';

// --- Firebase Configuration ---

// Use global variables provided by environment (may be undefined in dev)
declare const __firebase_config: string | undefined;
declare const __app_id: string | undefined;
declare const __initial_auth_token: string | undefined;

let app: FirebaseApp | null = null;
let auth: Auth | null = null;
let db: Firestore | null = null;
const appId: string = typeof __app_id !== 'undefined' && __app_id ? __app_id : 'mood-tracker-shared';

// Try to read config from injected global or Vite env, but tolerate missing config.
try {
  const raw = typeof __firebase_config !== 'undefined' && __firebase_config
    ? __firebase_config
    : (typeof import.meta !== 'undefined' && (import.meta.env as Record<string, unknown>).VITE_FIREBASE_CONFIG) ? (import.meta.env as Record<string, unknown>).VITE_FIREBASE_CONFIG : undefined;

  if (raw) {
    const firebaseConfig = JSON.parse(raw as string);
    app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = getFirestore(app);
  } else {
    console.warn('Firebase configuration not provided. Firebase disabled.');
  }
} catch (err) {
  console.error('Failed to initialize Firebase:', err);
}

// --- Auth Layout Component (Outside App to prevent re-renders on keystroke) ---
interface AuthLayoutProps {
  children: React.ReactNode;
  title: string;
  subtitle: string;
  authError: string;
  onBack: () => void;
}

const AuthLayout: React.FC<AuthLayoutProps> = ({ children, title, subtitle, authError, onBack }) => (
  <div className="max-w-md mx-auto mt-10 p-8 bg-white rounded-3xl shadow-xl border border-slate-100 animate-in fade-in slide-in-from-bottom-4">
    <button onClick={onBack} className="mb-6 text-slate-400 hover:text-indigo-600 flex items-center gap-2 text-sm font-medium transition-colors text-left">
      <ArrowLeft className="w-4 h-4" /> Back to Feed
    </button>
    <div className="text-center mb-8">
      <h2 className="text-3xl font-black text-slate-900">{title}</h2>
      <p className="text-slate-500 mt-2">{subtitle}</p>
    </div>
    {authError && (
      <div className="mb-6 p-4 bg-red-50 border border-red-100 text-red-600 text-sm rounded-xl flex items-center gap-2">
        <Info className="w-4 h-4" /> {authError}
      </div>
    )}
    {children}
  </div>
);

const App: React.FC = () => {
  const [user, setUser] = useState<User | null>(null);
  const [view, setView] = useState<ViewState>('feed');
  const [selectedMood, setSelectedMood] = useState<Mood | null>(null);
  const [description, setDescription] = useState<string>('');
  const [isSubmitted, setIsSubmitted] = useState<boolean>(false);
  const [feed, setFeed] = useState<MoodEntry[]>([]);
  const [isLoadingAuth, setIsLoadingAuth] = useState<boolean>(true);
  const [isLoadingData, setIsLoadingData] = useState<boolean>(true);
  
  // Auth Form State
  const [email, setEmail] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [displayName, setDisplayName] = useState<string>('');
  const [authError, setAuthError] = useState<string>('');
  const [isAuthLoading, setIsAuthLoading] = useState<boolean>(false);

  const moods: Mood[] = [
    { id: 1, emoji: '😢', label: 'Sad', color: 'bg-blue-50', border: 'border-blue-200', text: 'text-blue-600' },
    { id: 2, emoji: '😕', label: 'Meh', color: 'bg-gray-50', border: 'border-gray-200', text: 'text-gray-600' },
    { id: 3, emoji: '😊', label: 'Good', color: 'bg-green-50', border: 'border-green-200', text: 'text-green-600' },
    { id: 4, emoji: '😁', label: 'Great', color: 'bg-yellow-50', border: 'border-yellow-200', text: 'text-yellow-600' },
    { id: 5, emoji: '🤩', label: 'Amazing', color: 'bg-purple-50', border: 'border-purple-200', text: 'text-purple-600' },
  ];

  // Auth initialization (RULE 3 - Auth Before Queries)
  useEffect(() => {
    let mounted = true;

    const initAuth = async () => {
      if (!auth) {
        console.warn('Auth not initialized; skipping auth flow.');
        setIsLoadingAuth(false);
        return;
      }

      try {
        if (typeof __initial_auth_token !== 'undefined' && __initial_auth_token) {
          await signInWithCustomToken(auth, __initial_auth_token);
        }
      } catch (error) {
        console.error("Auth init error:", error);
      }
    };

    const unsubscribe = auth ? onAuthStateChanged(auth, (currentUser) => {
      if (mounted) {
        setUser(currentUser);
        setIsLoadingAuth(false);
      }
    }) : () => {};

    initAuth();
    return () => {
      mounted = false;
      try { unsubscribe(); } catch {
        // Ignore unsubscribe errors
      }
    };
  }, []);

  // Data fetching (RULE 1 - Strict Paths, RULE 3 - Guarded by User)
  useEffect(() => {
    if (!user) {
      setIsLoadingData(true);
      return;
    }

    if (!db) {
      console.warn('Firestore not initialized; skipping data subscription.');
      setIsLoadingData(true);
      return;
    }

    // Path must follow: /artifacts/{appId}/public/data/{collectionName}
    const moodsRef: CollectionReference<DocumentData> = collection(db, 'artifacts', appId, 'public', 'data', 'moods');
    
    // RULE 2: No complex queries, sorting in memory
    const unsubscribe = onSnapshot(moodsRef, (snapshot) => {
      const entries = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      })) as MoodEntry[];
      
      const sortedEntries = entries.sort((a, b) => {
        const timeA = a.timestamp?.toMillis ? a.timestamp.toMillis() : 0;
        const timeB = b.timestamp?.toMillis ? b.timestamp.toMillis() : 0;
        return timeB - timeA;
      });
      
      setFeed(sortedEntries);
      setIsLoadingData(false);
    }, (error) => {
      console.error("Firestore access error:", error);
      setIsLoadingData(false);
    });

    return () => unsubscribe();
  }, [user]);

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setIsAuthLoading(true);
    if (!auth) {
      setAuthError('Authentication is not configured.');
      setIsAuthLoading(false);
      return;
    }

    try {
      const userCredential = await createUserWithEmailAndPassword(auth as Auth, email, password);
      await updateProfile(userCredential.user, { displayName: displayName });
      setView('feed');
    } catch (error: unknown) {
      if (error instanceof Error) {
        setAuthError(error.message);
      } else {
        setAuthError(String(error));
      }
    } finally {
      setIsAuthLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setIsAuthLoading(true);
    if (!auth) {
      setAuthError('Authentication is not configured.');
      setIsAuthLoading(false);
      return;
    }

    try {
      await signInWithEmailAndPassword(auth as Auth, email, password);
      setView('feed');
    } catch {
      setAuthError('Invalid email or password.');
    } finally {
      setIsAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    if (!auth) {
      console.warn('Auth not configured; nothing to log out.');
      return;
    }

    try {
      await signOut(auth as Auth);
      setView('feed');
    } catch (error) {
      console.error("Logout error:", error);
    }
  };

  const getWordCount = (str: string): number => {
    return str.trim() === '' ? 0 : str.trim().split(/\s+/).length;
  };

  const wordCount = getWordCount(description);
  const isOverLimit = wordCount > 30;

  const handleSubmitMood = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMood || isOverLimit || !description.trim() || !user) return;
    if (!db) {
      console.error('Firestore is not configured; cannot post mood.');
      return;
    }

    try {
      const moodsRef = collection(db, 'artifacts', appId, 'public', 'data', 'moods');
      await addDoc(moodsRef, {
        username: user.displayName || user.email?.split('@')[0] || 'User',
        mood: selectedMood,
        text: description.trim(),
        timestamp: serverTimestamp(),
        userId: user.uid
      });

      setIsSubmitted(true);
      setSelectedMood(null);
      setDescription('');
      setTimeout(() => setIsSubmitted(false), 3000);
    } catch (error) {
      console.error("Error posting mood: ", error);
    }
  };

  const formatTime = (timestamp: Timestamp | null): string => {
    if (!timestamp) return 'Just now';
    try {
      const date = timestamp.toDate();
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return 'Recently';
    }
  };

  if (view === 'login') {
    return (
      <AuthLayout title="Welcome Back" subtitle="Sign in to share your feelings" authError={authError} onBack={() => setView('feed')}>
        <form onSubmit={handleLogin} className="space-y-4" key="login-form">
          <input 
            type="email" placeholder="Email" required autoComplete="off"
            className="w-full p-4 rounded-xl bg-slate-50 border-2 border-transparent focus:border-indigo-500 focus:bg-white outline-none"
            value={email} onChange={(e) => setEmail(e.target.value)}
          />
          <input 
            type="password" placeholder="Password" required autoComplete="off"
            className="w-full p-4 rounded-xl bg-slate-50 border-2 border-transparent focus:border-indigo-500 focus:bg-white outline-none"
            value={password} onChange={(e) => setPassword(e.target.value)}
          />
          <button 
            type="submit" disabled={isAuthLoading}
            className="w-full py-4 bg-indigo-600 text-white rounded-xl font-bold shadow-lg shadow-indigo-100 hover:bg-indigo-700 transition-all flex justify-center items-center gap-2"
          >
            {isAuthLoading ? 'Signing in...' : 'Sign In'}
          </button>
        </form>
        <div className="mt-6 text-center text-sm text-slate-500">
          Don't have an account? <button onClick={() => setView('signup')} className="text-indigo-600 font-bold hover:underline">Sign up</button>
        </div>
      </AuthLayout>
    );
  }

  if (view === 'signup') {
    return (
      <AuthLayout title="Join MoodShare" subtitle="Create an account to start tracking" authError={authError} onBack={() => setView('feed')}>
        <form onSubmit={handleSignUp} className="space-y-4" key="signup-form">
          <input 
            type="text" placeholder="Display Name" required autoComplete="off"
            className="w-full p-4 rounded-xl bg-slate-50 border-2 border-transparent focus:border-indigo-500 focus:bg-white outline-none"
            value={displayName} onChange={(e) => setDisplayName(e.target.value)}
          />
          <input 
            type="email" placeholder="Email" required autoComplete="off"
            className="w-full p-4 rounded-xl bg-slate-50 border-2 border-transparent focus:border-indigo-500 focus:bg-white outline-none"
            value={email} onChange={(e) => setEmail(e.target.value)}
          />
          <input 
            type="password" placeholder="Password (min 6 chars)" required minLength={6} autoComplete="off"
            className="w-full p-4 rounded-xl bg-slate-50 border-2 border-transparent focus:border-indigo-500 focus:bg-white outline-none"
            value={password} onChange={(e) => setPassword(e.target.value)}
          />
          <button 
            type="submit" disabled={isAuthLoading}
            className="w-full py-4 bg-indigo-600 text-white rounded-xl font-bold shadow-lg shadow-indigo-100 hover:bg-indigo-700 transition-all flex justify-center items-center gap-2"
          >
            {isAuthLoading ? 'Creating account...' : 'Create Account'}
          </button>
        </form>
        <div className="mt-6 text-center text-sm text-slate-500">
          Already have an account? <button onClick={() => setView('login')} className="text-indigo-600 font-bold hover:underline">Log in</button>
        </div>
      </AuthLayout>
    );
  }

  return (
    <div className="min-h-screen bg-[#f8fafc] font-sans text-slate-900 pb-20">
      <nav className="bg-white/80 backdrop-blur-md border-b sticky top-0 z-20 px-4 py-4">
        <div className="max-w-4xl mx-auto flex justify-between items-center w-full">
          <div className="flex items-center gap-2">
            <div className="bg-indigo-600 p-2 rounded-xl shadow-lg shadow-indigo-200">
              <Heart className="w-5 h-5 text-white" fill="white" />
            </div>
            <h1 className="text-xl font-black tracking-tight bg-clip-text text-transparent bg-linear-to-r from-indigo-600 to-violet-600">
              MoodShare
            </h1>
          </div>
          
          <div className="flex items-center gap-3">
            {isLoadingAuth ? (
              <div className="w-5 h-5 border-2 border-indigo-200 border-t-indigo-600 rounded-full animate-spin"></div>
            ) : user ? (
              <div className="flex items-center gap-3">
                <div className="hidden sm:block text-right">
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest leading-none">Logged in as</p>
                  <p className="text-sm font-bold text-slate-700 truncate max-w-30">{user.displayName || 'User'}</p>
                </div>
                <button 
                  onClick={handleLogout}
                  className="p-2.5 rounded-xl bg-slate-100 hover:bg-red-50 hover:text-red-600 transition-all text-slate-500"
                  title="Logout"
                >
                  <LogOut className="w-5 h-5" />
                </button>
              </div>
            ) : (
              <div className="flex gap-2">
                <button 
                  onClick={() => setView('login')}
                  className="px-4 py-2 text-sm font-bold text-indigo-600 hover:bg-indigo-50 rounded-xl transition-all flex items-center gap-1"
                >
                  <LogIn className="w-4 h-4" /> <span className="hidden xs:inline">Login</span>
                </button>
                <button 
                  onClick={() => setView('signup')}
                  className="px-4 py-2 text-sm font-bold bg-indigo-600 text-white rounded-xl shadow-lg shadow-indigo-100 hover:bg-indigo-700 transition-all flex items-center gap-1"
                >
                  <UserPlus className="w-4 h-4" /> <span className="hidden xs:inline">Sign Up</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </nav>

      <main className="max-w-2xl mx-auto px-4 py-8 space-y-12">
        {/* Post Form */}
        <section className="bg-white rounded-3xl p-6 shadow-sm border border-slate-100 relative overflow-hidden">
          {(isLoadingAuth || !user) && (
            <div className="absolute inset-0 bg-white/60 backdrop-blur-[2px] z-10 flex flex-col items-center justify-center p-6 text-center animate-in fade-in duration-500">
              <div className="bg-white p-6 rounded-2xl shadow-xl border border-slate-100 max-w-xs">
                <h3 className="text-lg font-bold mb-2">Want to share?</h3>
                <p className="text-slate-500 text-sm mb-4">Please log in or sign up to post your current mood to the feed.</p>
                <div className="flex flex-col gap-2">
                  <button onClick={() => setView('login')} className="w-full py-3 bg-indigo-600 text-white rounded-xl font-bold text-sm">Sign In</button>
                  <button onClick={() => setView('signup')} className="w-full py-3 bg-slate-100 text-slate-600 rounded-xl font-bold text-sm">Create Account</button>
                </div>
              </div>
            </div>
          )}

          <header className="mb-6">
            <h2 className="text-2xl font-bold">What's your mood?</h2>
            <p className="text-slate-500 text-sm">Share how you're feeling right now.</p>
          </header>

          {isSubmitted ? (
            <div className="py-12 flex flex-col items-center justify-center text-center space-y-4 animate-in zoom-in duration-300">
              <div className="bg-green-100 p-4 rounded-full">
                <CheckCircle2 className="w-10 h-10 text-green-600" />
              </div>
              <h3 className="text-lg font-bold">Shared successfully!</h3>
            </div>
          ) : (
            <form onSubmit={handleSubmitMood} className="space-y-6">
              <div className="grid grid-cols-5 gap-2 md:gap-4">
                {moods.map((m) => (
                  <button
                    key={m.id} type="button" onClick={() => setSelectedMood(m)}
                    className={`flex flex-col items-center p-3 rounded-2xl transition-all border-2 ${
                      selectedMood?.id === m.id ? `${m.border} ${m.color} scale-105 shadow-sm` : 'border-transparent bg-slate-50 hover:bg-slate-100'
                    }`}
                  >
                    <span className="text-3xl mb-1">{m.emoji}</span>
                    <span className={`text-[10px] font-bold uppercase tracking-tighter ${selectedMood?.id === m.id ? m.text : 'text-slate-400'}`}>
                      {m.label}
                    </span>
                  </button>
                ))}
              </div>

              <div className="space-y-2 relative">
                <textarea
                  value={description} onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setDescription(e.target.value)}
                  placeholder="How are you feeling? (Briefly...)"
                  className={`w-full min-h-25 p-4 rounded-xl bg-slate-50 border-2 border-slate-50 focus:border-indigo-500 focus:bg-white transition-all outline-none resize-none ${isOverLimit ? 'border-red-300' : ''}`}
                />
                <div className={`absolute bottom-3 right-3 text-[10px] font-bold px-2 py-1 rounded ${isOverLimit ? 'bg-red-500 text-white' : 'bg-white/80 text-slate-400'}`}>
                  {wordCount}/30 WORDS
                </div>
              </div>

              <button
                type="submit" disabled={!selectedMood || wordCount === 0 || isOverLimit}
                className="w-full py-4 bg-indigo-600 text-white rounded-xl font-bold shadow-xl shadow-indigo-100 hover:bg-indigo-700 transition-all disabled:opacity-30 flex justify-center items-center gap-2"
              >
                <Send className="w-4 h-4" /> Post My Mood
              </button>
            </form>
          )}
        </section>

        {/* Community Feed */}
        <section className="space-y-6">
          <div className="flex items-center justify-between px-2">
            <h2 className="text-xl font-bold flex items-center gap-2">Community Feed</h2>
            <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest flex items-center gap-2">
              <span className="w-2 h-2 bg-green-500 rounded-full animate-pulse"></span> Live
            </div>
          </div>

          <div className="space-y-4">
            {isLoadingAuth ? (
              <div className="flex flex-col items-center py-20 text-slate-400">
                <div className="w-8 h-8 border-4 border-indigo-100 border-t-indigo-600 rounded-full animate-spin mb-4"></div>
                <p className="text-sm font-medium">Loading...</p>
              </div>
            ) : !user ? (
              <div className="text-center py-20 bg-white rounded-3xl border-2 border-dashed border-slate-200 text-slate-400">
                Join to view posts
              </div>
            ) : isLoadingData ? (
              <div className="flex flex-col items-center py-20 text-slate-400">
                <div className="w-8 h-8 border-4 border-indigo-100 border-t-indigo-600 rounded-full animate-spin mb-4"></div>
                <p className="text-sm font-medium">Connecting to community...</p>
              </div>
            ) : feed.length === 0 ? (
              <div className="text-center py-20 bg-white rounded-3xl border-2 border-dashed border-slate-200 text-slate-400">
                Be the first to share your mood!
              </div>
            ) : (
              feed.map((entry) => (
                <div key={entry.id} className="bg-white p-5 rounded-3xl shadow-sm border border-slate-100 flex gap-4 animate-in slide-in-from-bottom-2 duration-300">
                  <div className={`w-14 h-14 rounded-2xl shrink-0 flex items-center justify-center text-3xl shadow-sm ${entry.mood?.color || 'bg-slate-50'}`}>
                    {entry.mood?.emoji || '❔'}
                  </div>
                  <div className="grow min-w-0">
                    <div className="flex justify-between items-start mb-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-bold text-sm text-slate-900 truncate">{entry.username}</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 font-bold uppercase tracking-tighter shrink-0">
                          {entry.mood?.label}
                        </span>
                      </div>
                      <span className="text-[10px] text-slate-400 font-bold flex items-center gap-1 shrink-0">
                        <Clock className="w-3 h-3" /> {formatTime(entry.timestamp)}
                      </span>
                    </div>
                    <p className="text-slate-600 text-sm leading-relaxed wrap-break-word">{entry.text}</p>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </main>
    </div>
  );
};

export default App;
