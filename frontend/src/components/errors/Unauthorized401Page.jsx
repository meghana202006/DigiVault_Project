import React from 'react';
import { useNavigate } from 'react-router-dom';

function Unauthorized401Page() {
  const navigate = useNavigate();

  return (
    <div className="min-h-screen bg-slate-950 flex justify-center px-3 py-50">
      <div className="text-center max-w-2xl">
        <div className="text-base sm:text-3xl font-semibold font-[Syne] scale-y-125 mb-15 tracking-[0.2em] text-red-400 mb-4 uppercase">
          401 – Unauthorized
        </div>

        <h1 className="text-5xl sm:text-6xl font-semibold text-red-400 mb-10">
          Access Denied
        </h1>

        <p className="text-lg sm:text-xl text-slate-300/90 leading-relaxed mb-20">
          You don&apos;t have permission to view this page.
          <br className="hidden sm:block" />
          <span className="block mt-1">
            Please sign in with valid credentials to continue.
          </span>
        </p>

        <div className="flex flex-col sm:flex-row items-center justify-center gap-5 sm:gap-5">
          <button
            type="button"
            onClick={() => navigate('/login')}
            className="inline-flex items-center justify-center rounded-xl bg-cyan-500 px-10 py-4 text-sm sm:text-lg font-semibold text-slate-950 shadow-[0_14px_40px_rgba(34,211,238,0.55)] hover:bg-cyan-400 hover:shadow-[0_18px_55px_rgba(34,211,238,0.75)] transition-all duration-200 active:translate-y-[1px]"
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => navigate('/')}
            className="inline-flex items-center justify-center rounded-xl border border-slate-700/80 bg-slate-900/60 px-8 py-4 text-sm sm:text-lg font-semibold text-slate-200 hover:border-slate-500 hover:bg-slate-800/80 transition-all duration-200"
          >
            Go Home
          </button>
        </div>
      </div>
    </div>
  );
}

export default Unauthorized401Page;

